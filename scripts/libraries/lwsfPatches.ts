import { replaceOnce } from '../utils/patch'

/**
 * Patches src/rpc.cpp to add the light wallet setting to requests, and to
 * optionally route requests through a JS-side fetch bridge (used for Nym
 * mixnet support).
 */
export function patchRpcCpp(source: string): string {
  // Add the light wallet setting and the nym-fetch declarations after includes.
  const withIncludes = replaceOnce(
    source,
    'lwsf rpc.cpp includes',
    '#include "wire/wrappers_impl.h"',
    `#include "wire/wrappers_impl.h"
#include <chrono>
#include <cstdint>
#include <limits>
#include <stdexcept>

// Light wallet setting for requests (added by react-native build)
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
  std::string getBaseUrl();
  Response performFetch(
      const std::string& url,
      const std::string& method,
      const std::string& headersJson,
      const std::string& body,
      std::uint64_t timeoutMs);
}`
  )
  // Modify invoke_payload to (1) add the light wallet setting to the JSON body
  // and (2) use the JS fetch bridge when Nym is enabled.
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
    `expect<std::string> invoke_payload(http_client& client, const boost::string_ref prefix, boost::string_ref endpoint, const epee::byte_slice payload)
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

    // Add the light wallet setting if set (added by react-native build)
    std::string body_str;
    const std::string& key = config::api_key();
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
    if (nymfetch::isEnabled()) {
      const std::string base = nymfetch::getBaseUrl();
      if (base.empty()) return {error::no_response};
      std::string path(endpoint.data(), endpoint.size());
      if (path.empty() || path.front() != '/') path.insert(path.begin(), '/');
      const std::string url = base + path;
      try {
        // Nym mixnet round-trips routinely exceed the config::rpc_timeout
        // used for the direct client below (the mixFetch client itself allows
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
