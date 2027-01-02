import { replaceOnce } from '../utils/patch'

/**
 * Patches monero/src/net/http.cpp so that `client_factory::create()`
 * returns a nym-aware http client for a wallet that is opened with Nym,
 * and the default `client` for one that is opened without it. When the
 * wallet's choice is not declared, it returns the nym-aware client if the
 * nym-fetch interceptor is enabled at that time. The nym-aware client routes
 * all wallet2-driven (monerod) HTTP calls through the JS fetch bridge the
 * same way the LWSF backend is routed via the rpc.cpp patch.
 */
export function patchHttpCpp(source: string): string {
  const withClient = replaceOnce(
    source,
    'monero http.cpp includes',
    '#include "socks_connect.h"',
    `#include "socks_connect.h"

// --- react-native build: nym-fetch interceptor ------------------------------
#include <chrono>
#include <cstdint>
#include <cstdio>
#include <limits>

#include "net/http_base.h"

// Forward declarations for the nym-fetch interceptor. The actual symbols
// are defined in src/monero-wrapper/nym-fetch.cpp and linked together with
// the monero static libraries in the final ffi module.
namespace nymfetch {
  struct Response { int status; std::string body; };
  bool isEnabled();
  bool isOpeningAddressUsable();
  bool isOpeningWithNym();
  bool isOpeningWaiting();
  Response performFetch(
      const std::string& url,
      const std::string& method,
      const std::string& headersJson,
      const std::string& body,
      std::uint64_t timeoutMs);
}

namespace rn_nym_http {

// Minimal concrete abstract_http_client that routes every invoke() call
// through nymfetch::performFetch. Connect / disconnect / proxy operations
// are accepted but treated as no-ops because the JS side owns the actual
// transport (mixFetch through the Nym mixnet).
class NymHttpClient final : public epee::net_utils::http::abstract_http_client {
public:
  // A client whose address is not usable fails every request. One that waits
  // for Nym fails its requests while Nym is off.
  NymHttpClient(bool address_usable, bool waits_for_nym)
      : m_address_usable(address_usable), m_waits_for_nym(waits_for_nym) {}
  ~NymHttpClient() override = default;

  bool set_proxy(const std::string& /*address*/) override { return true; }

  void set_server(std::string host,
                  std::string port,
                  boost::optional<epee::net_utils::http::login> /*user*/,
                  epee::net_utils::ssl_options_t ssl_options =
                      epee::net_utils::ssl_support_t::e_ssl_support_autodetect)
      override {
    m_host = std::move(host);
    m_port = std::move(port);
    m_use_https = (ssl_options.support ==
                   epee::net_utils::ssl_support_t::e_ssl_support_enabled);
  }

  void set_auto_connect(bool /*auto_connect*/) override {}
  bool connect(std::chrono::milliseconds /*timeout*/) override { return true; }
  bool disconnect() override { return true; }
  bool is_connected(bool* ssl = nullptr) override {
    if (ssl != nullptr) *ssl = m_use_https;
    return true;
  }

  bool invoke(const boost::string_ref uri,
              const boost::string_ref method,
              const boost::string_ref body,
              std::chrono::milliseconds timeout,
              const epee::net_utils::http::http_response_info**
                  ppresponse_info = nullptr,
              const epee::net_utils::http::fields_list& additional_params =
                  epee::net_utils::http::fields_list()) override {
    return dispatch(uri, method, body, timeout, ppresponse_info,
                    additional_params);
  }

  bool invoke_get(const boost::string_ref uri,
                  std::chrono::milliseconds timeout,
                  const std::string& body = std::string(),
                  const epee::net_utils::http::http_response_info**
                      ppresponse_info = nullptr,
                  const epee::net_utils::http::fields_list& additional_params =
                      epee::net_utils::http::fields_list()) override {
    return dispatch(uri, boost::string_ref("GET", 3),
                    boost::string_ref(body.data(), body.size()), timeout,
                    ppresponse_info, additional_params);
  }

  std::uint64_t get_bytes_sent() const override { return m_bytes_sent; }
  std::uint64_t get_bytes_received() const override { return m_bytes_received; }

private:
  bool dispatch(const boost::string_ref uri,
                const boost::string_ref method,
                const boost::string_ref body,
                std::chrono::milliseconds timeout,
                const epee::net_utils::http::http_response_info**
                    ppresponse_info,
                const epee::net_utils::http::fields_list& additional_params) {
    // Monerod wallet2 calls carry their target through set_server(), so
    // each client uses its own host and port.
    if (!m_address_usable || m_host.empty()) return false;
    if (m_waits_for_nym && !nymfetch::isEnabled()) return false;
    // wallet2 re-issues set_server() with autodetect SSL during sync, so
    // m_use_https is unreliable and would emit http:// on port 443, breaking
    // every monerod RPC under Nym (sync, fee/output queries, broadcast). The
    // non-Nym epee client keeps the scheme from the daemon address, which is
    // why monerod works with Nym off but not on. Treat the standard HTTPS port
    // as https. Known gap: an https daemon on a non-standard port still gets
    // http:// URLs under Nym. Nothing upstream seeds m_use_https for wallet2
    // (WalletImpl::doInit drops the API-level use_ssl flag, and openWallet
    // deliberately passes use_ssl=false for lwsf's TLS behavior; see the
    // comment in monero-methods.cpp openWallet).
    const bool use_https = m_use_https || m_port == "443";
    // The URL parser removes the brackets of an IPv6 host.
    const bool is_ipv6 = m_host.find(':') != std::string::npos;
    std::string base = use_https ? "https://" : "http://";
    base += is_ipv6 ? "[" + m_host + "]" : m_host;
    if (!m_port.empty()) base += ":" + m_port;
    std::string path(uri.data(), uri.size());
    if (path.empty() || path.front() != '/') path.insert(path.begin(), '/');
    const std::string url = base + path;

    // Serialize additional_params into a tiny hand-rolled
    // JSON object. We keep this dependency-free to avoid pulling rapidjson
    // through the epee layer.
    std::string headersJson = "{";
    bool first = true;
    const auto appendHeader = [&](const std::string& name,
                                  const std::string& value) {
      if (!first) headersJson += ",";
      first = false;
      headersJson += "\\"";
      headersJson += escapeJson(name);
      headersJson += "\\":\\"";
      headersJson += escapeJson(value);
      headersJson += "\\"";
    };
    for (const auto& kv : additional_params) {
      appendHeader(kv.first, kv.second);
    }
    headersJson += "}";

    const std::string method_str(method.data(), method.size());
    const std::string body_str(body.data(), body.size());

    m_bytes_sent += body.size();

    try {
      const auto r = nymfetch::performFetch(
          url, method_str, headersJson, body_str,
          static_cast<std::uint64_t>(
              timeout.count() > 0 ? timeout.count() : 60000));
      if (r.status <= 0 || r.status > std::numeric_limits<int>::max()) {
        return false;
      }
      m_response_info.clear();
      m_response_info.m_response_code = r.status;
      m_response_info.m_body = r.body;
      m_response_info.m_http_ver_hi = 1;
      m_response_info.m_http_ver_lo = 1;
      m_bytes_received += r.body.size();
      if (ppresponse_info != nullptr) {
        *ppresponse_info = std::addressof(m_response_info);
      }
      return true;
    } catch (const std::exception&) {
      return false;
    }
  }

  static std::string escapeJson(const std::string& in) {
    std::string out;
    out.reserve(in.size());
    for (char c : in) {
      switch (c) {
        case '"': out += "\\\\\\""; break;
        case '\\\\': out += "\\\\\\\\"; break;
        case '\\n': out += "\\\\n"; break;
        case '\\r': out += "\\\\r"; break;
        case '\\t': out += "\\\\t"; break;
        default:
          if (static_cast<unsigned char>(c) < 0x20) {
            char buf[8];
            std::snprintf(buf, sizeof(buf), "\\\\u%04x",
                          static_cast<unsigned>(c) & 0xff);
            out += buf;
          } else {
            out += c;
          }
      }
    }
    return out;
  }

  const bool m_address_usable;
  const bool m_waits_for_nym;
  epee::net_utils::http::http_response_info m_response_info;
  std::string m_host;
  std::string m_port;
  bool m_use_https = false;
  std::uint64_t m_bytes_sent = 0;
  std::uint64_t m_bytes_received = 0;
};

} // namespace rn_nym_http
// --- end react-native build patch -------------------------------------------`
  )
  return replaceOnce(
    withClient,
    'monero http.cpp client_factory',
    `std::unique_ptr<epee::net_utils::http::abstract_http_client> client_factory::create()
{
  return std::unique_ptr<epee::net_utils::http::abstract_http_client>(new client());
}`,
    `std::unique_ptr<epee::net_utils::http::abstract_http_client> client_factory::create()
{
  // react-native build: divert to the JS fetch bridge for a wallet that opens
  // with Nym, so monerod RPC calls travel through Nym like the lwsf backend
  // does.
  if (nymfetch::isOpeningWithNym()) {
    return std::unique_ptr<epee::net_utils::http::abstract_http_client>(
        new rn_nym_http::NymHttpClient(
            nymfetch::isOpeningAddressUsable(), nymfetch::isOpeningWaiting()));
  }
  return std::unique_ptr<epee::net_utils::http::abstract_http_client>(new client());
}`
  )
}
