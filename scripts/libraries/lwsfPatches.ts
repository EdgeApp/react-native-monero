import { replaceOnce } from '../utils/patch'

/**
 * Patches src/rpc.h so that each HTTP client keeps the address of its own
 * server, its light wallet setting and whether it waits for Nym, and declares
 * `bind_server`, which fills them.
 */
export function patchRpcH(source: string): string {
  const withStd = replaceOnce(
    source,
    'lwsf rpc.h standard includes',
    '#include <ctime>',
    `#include <atomic>
#include <ctime>
#include <string>`
  )
  const withClient = replaceOnce(
    withStd,
    'lwsf rpc.h includes',
    '#include "ringct/rctTypes.h" // monero/src',
    `#include "net/http_client.h" // monero/contrib/epee/include
#include "ringct/rctTypes.h" // monero/src`
  )
  return replaceOnce(
    withClient,
    'lwsf rpc.h http_client',
    `  using http_client = epee::net_utils::http::http_simple_client_template<
    epee::net_utils::blocked_mode_client
  >;
`,
    `  //! HTTP client that keeps the address of its own server
  struct http_client : epee::net_utils::http::http_simple_client_template<
    epee::net_utils::blocked_mode_client
  >
  {
    //! Light wallet setting that goes with each request, empty for none
    std::string api_key;
    //! scheme://host[:port] for requests over Nym, empty when not usable
    std::string nym_base_url;
    //! True for a wallet declared with Nym, whose requests fail while Nym is off
    bool waits_for_nym = false;
    //! True once \`bind_server\` has run
    std::atomic<bool> server_bound{false};
  };

  //! Keep the address of the server at \`url\`, the current light wallet setting,
  //! and whether the opening wallet waits for Nym, in \`client\`. Call right
  //! after \`parse_url\`. Trims the scheme of \`url\` and makes it lower case.
  void bind_server(http_client& client, epee::net_utils::http::url_content& url);
`
  )
}

/**
 * Patches src/rpc.cpp to add the light wallet setting to requests, to
 * optionally route requests through a JS-side fetch bridge (used for Nym
 * mixnet support), to fail the requests of a client that waits for Nym while
 * Nym is off, and to define `bind_server`.
 */
export function patchRpcCpp(source: string): string {
  // Add the light wallet setting and the nym-fetch declarations after includes.
  const withIncludes = replaceOnce(
    source,
    'lwsf rpc.cpp includes',
    '#include "wire/wrappers_impl.h"',
    `#include "wire/wrappers_impl.h"
#include <boost/algorithm/string/case_conv.hpp>
#include <boost/algorithm/string/trim.hpp>
#include <chrono>
#include <cstdint>
#include <limits>
#include <stdexcept>
#include <string>
#include <utility>

// Setting for the light wallet that opens next (added by react-native build).
// bind_server copies it to the client of that wallet.
namespace lwsf { namespace config {
  static std::string g_api_key;
  const std::string& api_key() { return g_api_key; }
  void set_api_key(const std::string& k) { g_api_key = k; }
}}

// Forward declarations for the nym-fetch interceptor (added by
// react-native build). These symbols are defined in nym-fetch.cpp and
// linked into the ffi module at link time.
namespace nymfetch {
  struct Response { int status; std::string body; };
  bool isEnabled();
  bool isOpeningWaiting();
  Response performFetch(
      const std::string& url,
      const std::string& method,
      const std::string& headersJson,
      const std::string& body,
      std::uint64_t timeoutMs);
}`
  )
  // Define bind_server, and modify invoke_payload to (1) add the light wallet
  // setting to the JSON body, (2) fail the request of a client that waits for Nym
  // while Nym is off, and (3) use the JS fetch bridge when Nym is enabled.
  // The address check in bind_server has the same rule for the host as
  // src/monero-wrapper/node-address.hpp, and edge-currency-accountbased logs by
  // it, so keep them equal.
  return replaceOnce(
    withIncludes,
    'lwsf rpc.cpp invoke_payload',
    `expect<std::string> invoke_payload(http_client& client, const boost::string_ref prefix, boost::string_ref endpoint, const epee::byte_slice payload)
  {
    static const epee::net_utils::http::fields_list headers{
      {"Content-Type", "application/json; charset=utf-8"}
    };

    if (!client.is_connected())
    {
      if (!client.connect(config::connect_timeout))
        return {error::no_response};
    }

    std::string real;
    if (!prefix.empty())
    {
      real = std::string{prefix} + std::string{endpoint};
      endpoint = real;
    }

    const epee::net_utils::http::http_response_info* response = nullptr;
    if (!client.invoke(endpoint, "POST", {reinterpret_cast<const char*>(payload.data()), payload.size()}, config::rpc_timeout, std::addressof(response), headers))
      return {error::no_response};`,
    `void bind_server(http_client& client, epee::net_utils::http::url_content& url)
  {
    client.api_key = config::api_key();
    client.nym_base_url.clear();

    // The caller compares the scheme too, so change it in place.
    boost::algorithm::trim(url.schema);
    boost::algorithm::to_lower(url.schema);
    const bool valid_scheme = url.schema == "http" || url.schema == "https";
    // The URL parser can leave these in the host, or text in front of the path.
    const bool valid_host = !url.host.empty() &&
      url.host.find_first_of("@#?\\\\ \\t\\n\\v\\f\\r") == std::string::npos;
    const bool valid_path = url.uri.empty() || url.uri.front() == '/';
    if (valid_scheme && valid_host && valid_path)
    {
      // The URL parser removes the brackets of an IPv6 host.
      const bool is_ipv6 = url.host.find(':') != std::string::npos;
      std::string base = url.schema + "://";
      base += is_ipv6 ? "[" + url.host + "]" : url.host;
      if (url.port) base += ":" + std::to_string(url.port);
      client.nym_base_url = std::move(base);
    }

    client.waits_for_nym = nymfetch::isOpeningWaiting();

    client.server_bound = true;
  }

  expect<std::string> invoke_payload(http_client& client, const boost::string_ref prefix, boost::string_ref endpoint, const epee::byte_slice payload)
  {
    static const epee::net_utils::http::fields_list headers{
      {"Content-Type", "application/json; charset=utf-8"}
    };

    std::string real;
    if (!prefix.empty())
    {
      real = std::string{prefix} + std::string{endpoint};
      endpoint = real;
    }

    // Add the client's light wallet setting if set (added by react-native build)
    std::string body_str;
    const std::string& key = client.api_key;
    if (!key.empty()) {
      std::string original(reinterpret_cast<const char*>(payload.data()), payload.size());
      size_t pos = original.rfind('}');
      if (pos != std::string::npos && pos > 0) {
        body_str = original.substr(0, pos);
        if (original[pos-1] != '{') body_str += ",";
        body_str += "\\"api_key\\":\\"" + key + "\\"}";
      } else {
        body_str = original;
      }
    } else {
      body_str.assign(reinterpret_cast<const char*>(payload.data()), payload.size());
    }

    // Nym path: delegate to the JS fetch bridge. The JS layer is responsible
    // for actually executing the request through mixFetch. Keep this block
    // before the socket connect below, which is only for requests without Nym.
    // One reading decides both the check and the route, since Nym can stop at
    // any moment.
    const bool nym_enabled = nymfetch::isEnabled();
    if (client.waits_for_nym && !nym_enabled) return {error::no_response};
    if (nym_enabled) {
      const std::string& base = client.nym_base_url;
      if (base.empty()) return {error::no_response};
      std::string path(endpoint.data(), endpoint.size());
      if (path.empty() || path.front() != '/') path.insert(path.begin(), '/');
      const std::string url = base + path;
      try {
        // Nym mixnet round-trips routinely exceed the config::rpc_timeout
        // used for the default client below (the mixFetch client itself allows
        // 300s). A single-shot spend RPC (get_random_outs, submit_raw_tx) has
        // no retry, so a short budget makes LWS sends over Nym fail deterministically
        // while the retrying sync loop merely limps. Give the Nym path a generous
        // budget instead.
        const std::uint64_t nymTimeoutMs = 120000;
        const auto r = nymfetch::performFetch(
          url, "POST",
          std::string("{\\"Content-Type\\":\\"application/json; charset=utf-8\\"}"),
          body_str,
          nymTimeoutMs);
        if (r.status == 200 || r.status == 201) return r.body;
        if (r.status <= 0 || std::numeric_limits<int>::max() < r.status)
          return {error::invalid_code};
        return {error(int(r.status))};
      } catch (const std::exception&) {
        return {error::no_response};
      }
    }

    if (!client.is_connected())
    {
      if (!client.connect(config::connect_timeout))
        return {error::no_response};
    }

    const epee::net_utils::http::http_response_info* response = nullptr;
    if (!client.invoke(endpoint, "POST", body_str, config::rpc_timeout, std::addressof(response), headers))
      return {error::no_response};`
  )
}

/**
 * Patches src/wallet.cpp so that a wallet keeps its server address, and its
 * refresh thread starts only once that address is set.
 */
export function patchWalletCpp(source: string): string {
  const withBind = replaceOnce(
    source,
    'lwsf wallet.cpp init',
    `      if (!epee::net_utils::parse_url(daemon_address, url))
        throw std::runtime_error{"Invalid LWS URL: " + daemon_address};
`,
    `      if (!epee::net_utils::parse_url(daemon_address, url))
        throw std::runtime_error{"Invalid LWS URL: " + daemon_address};
      rpc::bind_server(data_->client, url);
`
  )
  return replaceOnce(
    withBind,
    'lwsf wallet.cpp startRefresh',
    `  void wallet::startRefresh()
  {
`,
    `  void wallet::startRefresh()
  {
    // The thread reads the client's settings, so it starts after \`init\` has
    // set the server. Queued work stays in the queue until then.
    if (!data_->client.server_bound)
      return;

`
  )
}

/** Patches src/wallet_manager.cpp so that its client keeps its server address. */
export function patchWalletManagerCpp(source: string): string {
  return replaceOnce(
    source,
    'lwsf wallet_manager.cpp setDaemonAddress',
    `        if (!epee::net_utils::parse_url(address, url))
          throw std::runtime_error{"Invalid LWS URL: " + address};
`,
    `        if (!epee::net_utils::parse_url(address, url))
          throw std::runtime_error{"Invalid LWS URL: " + address};
        rpc::bind_server(client_, url);
`
  )
}
