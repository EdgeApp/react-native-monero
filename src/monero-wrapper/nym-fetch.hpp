#ifndef NYM_FETCH_HPP_INCLUDED
#define NYM_FETCH_HPP_INCLUDED

#include <cstdint>
#include <functional>
#include <string>

namespace nymfetch {

/**
 * Callback invoked when C++ needs JS to perform an HTTP request.
 *
 * Parameters (all strings to keep the platform bridges simple):
 *   requestId    - unique ID used to match the response to this request
 *   url          - fully-qualified URL (scheme://host[:port]/path)
 *   method       - HTTP method ("GET", "POST", etc.)
 *   headersJson  - JSON object of header name -> value
 *   bodyBase64   - request body encoded as base64 (may be empty)
 *
 * The callback must arrange for either `resolveFetch` or `rejectFetch` to
 * eventually be invoked with the same requestId.
 */
using FetchRequestCallback = std::function<void(
    const std::string& requestId,
    const std::string& url,
    const std::string& method,
    const std::string& headersJson,
    const std::string& bodyBase64)>;

/** Register the callback that delivers outbound fetch requests to JS. */
void setFetchRequestCallback(FetchRequestCallback cb);

/**
 * Turn the Nym-over-JS-fetch interceptor on/off.
 *
 * While enabled, LWSF (and optionally wallet2) HTTP calls are redirected
 * through the registered FetchRequestCallback instead of the default
 * epee::http_client. While disabled, the requests of a wallet declared with Nym
 * (see isOpeningWaiting) fail until it is enabled again, and other LWSF calls
 * use the default client. A full node wallet gets its client when it opens, so
 * this does not change which client an open one has.
 */
void setEnabled(bool enabled);
bool isEnabled();

/**
 * Whether requests over Nym can use the full node address of the wallet that
 * is opening (see node-address.hpp). openWallet sets it while it opens a
 * wallet. If that wallet opens with Nym (see isOpeningWithNym), the full node
 * client takes the value when it is created, and fails every request when it
 * is false.
 */
void setOpeningAddressUsable(bool usable);
bool isOpeningAddressUsable();

/** What setWalletNym declared for a wallet. */
enum class OpeningChoice { notDeclared, withNym, withoutNym };

/**
 * The choice of the wallet that is opening. openWallet sets it while it opens
 * a wallet, and it is notDeclared at any other time.
 */
void setOpeningChoice(OpeningChoice choice);

/**
 * Whether the full node wallet that is opening gets the Nym client. Without a
 * declared choice, that is whether the interceptor is on.
 */
bool isOpeningWithNym();

/**
 * Whether the wallet that is opening waits for Nym: its requests fail while the
 * interceptor is off. True only for a wallet declared with Nym. Its HTTP client
 * takes the value and keeps it until the wallet closes.
 */
bool isOpeningWaiting();

/** Response shape returned by performFetch. */
struct Response {
    int status = 0;
    std::string body;                    // Raw bytes (already base64-decoded).
};

/**
 * Synchronously perform a fetch by delegating to JS through the registered
 * callback. Blocks the calling thread on a std::future until JS resolves or
 * rejects the request, or until timeoutMs elapses.
 *
 * Throws std::runtime_error on rejection or timeout.
 */
Response performFetch(
    const std::string& url,
    const std::string& method,
    const std::string& headersJson,
    const std::string& body,
    std::uint64_t timeoutMs);

/** Called from the JS side to complete a pending request successfully. */
void resolveFetch(
    const std::string& requestId,
    int status,
    const std::string& body);

/** Called from the JS side to complete a pending request with an error. */
void rejectFetch(
    const std::string& requestId,
    const std::string& errorMessage);

} // namespace nymfetch

#endif
