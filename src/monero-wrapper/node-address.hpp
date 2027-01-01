#pragma once

#include <string>

/**
 * Whether requests over Nym can use this full node address.
 *
 * The URL parser takes everything up to the first `/` or `:` as the host, so
 * it can leave an `@`, a `#`, a `?`, a `\` or white space there. The client
 * sees only the parsed host and port, so this checks the address as written:
 * no `@` before the first `/` after the scheme, and none of the others in the
 * host.
 *
 * `bind_server` in scripts/libraries/lwsfPatches.ts has the same rule for light
 * wallet servers, and edge-currency-accountbased logs by it, so keep them equal.
 */
inline bool isUsableNodeAddress(const std::string& address) {
  const size_t colon = address.find(':');
  const bool hasScheme =
    colon != std::string::npos && address.compare(colon, 3, "://") == 0;
  const size_t start = hasScheme ? colon + 3 : 0;
  const std::string server =
    address.substr(start, address.find('/', start) - start);

  const bool isIpv6 = !server.empty() && server.front() == '[';
  const std::string host = server.substr(0, server.find(isIpv6 ? ']' : ':'));
  return server.find('@') == std::string::npos &&
    host.find_first_of("#?\\ \t\n\v\f\r") == std::string::npos;
}
