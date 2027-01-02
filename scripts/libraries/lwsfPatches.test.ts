/* eslint-disable @typescript-eslint/no-floating-promises -- node:test waits for its own suites */

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { assertOrder } from '../utils/assertOrder'
import {
  patchRpcCpp,
  patchRpcH,
  patchWalletCpp,
  patchWalletManagerCpp
} from './lwsfPatches'

// Each source is a list of short excerpts of the pinned lwsf file. The ones
// at odd positions are the anchors of the patches:
const rpcH = [
  '#include <boost/variant.hpp>\n',
  '#include <ctime>',
  '\n#include "crypto/crypto.h"   // monero/src\n',
  '#include "ringct/rctTypes.h" // monero/src',
  '\nnamespace lwsf { namespace internal { namespace rpc\n{\n',
  `  using http_client = epee::net_utils::http::http_simple_client_template<
    epee::net_utils::blocked_mode_client
  >;
`,
  '\n  enum class error : int\n'
]

const rpcCpp = [
  '#include "wire/wrapper/trusted_array.h"\n',
  '#include "wire/wrappers_impl.h"',
  '\n\nnamespace lwsf { namespace internal { namespace rpc\n{\n  ',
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
  '\n    if (!response)\n      return {error::no_response};\n  }\n'
]

const walletCpp = [
  `    try
    {
      epee::net_utils::http::url_content url{};
`,
  `      if (!epee::net_utils::parse_url(daemon_address, url))
        throw std::runtime_error{"Invalid LWS URL: " + daemon_address};
`,
  `
      if (!proxy_address.empty() && !setProxy(proxy_address))
        return false;

      data_->client.set_server(std::move(url.host), std::to_string(url.port), std::move(login), std::move(options));
  }

`,
  `  void wallet::startRefresh()
  {
`,
  `    const boost::lock_guard<boost::mutex> lock{thread_sync_};
    state old_state = state::stop;
      old_state = thread_state_;
  }
`
]

const walletManagerCpp = [
  '        epee::net_utils::http::url_content url{};\n',
  `        if (!epee::net_utils::parse_url(address, url))
          throw std::runtime_error{"Invalid LWS URL: " + address};
`,
  `
        client_prefix_ = std::move(url.uri);
        client_.set_server(std::move(url.host), std::to_string(url.port), boost::none, std::move(options));
`
]

const patches = {
  patchRpcH: { patch: patchRpcH, parts: rpcH },
  patchRpcCpp: { patch: patchRpcCpp, parts: rpcCpp },
  patchWalletCpp: { patch: patchWalletCpp, parts: walletCpp },
  patchWalletManagerCpp: {
    patch: patchWalletManagerCpp,
    parts: walletManagerCpp
  }
}

for (const [name, { patch, parts }] of Object.entries(patches)) {
  describe(name, () => {
    it('throws when an anchor is missing or repeated', () => {
      for (let i = 1; i < parts.length; i += 2) {
        const missing = parts.filter((_, index) => index !== i)
        assert.throws(() => patch(missing.join('')), /must match the pinned/)
        const repeated = [...parts, parts[i]]
        assert.throws(() => patch(repeated.join('')), /must match the pinned/)
      }
    })
  })
}

// The patched sources, in the parts that the tests below read:
const header = patchRpcH(rpcH.join(''))
const rpc = patchRpcCpp(rpcCpp.join(''))
const invokeStart = rpc.indexOf('expect<std::string> invoke_payload(')
const bind = rpc.slice(rpc.indexOf('void bind_server('), invokeStart)
const invoke = rpc.slice(invokeStart)

describe('light wallet setting', () => {
  it('belongs to each client', () => {
    assertOrder(header, ['struct http_client :', 'std::string api_key;', '};'])
  })

  it('is taken when the server is set', () => {
    assertOrder(bind, [
      'client.api_key = config::api_key();',
      'client.server_bound = true;'
    ])
  })

  it('is read from the client', () => {
    assert.ok(!invoke.includes('config::api_key()'))
    assertOrder(invoke, [
      'const std::string& key = client.api_key;',
      'if (!key.empty()) {',
      '\\"api_key\\":\\"" + key + "\\"}";',
      'nymfetch::performFetch(',
      '          body_str,\n          nymTimeoutMs);',
      'client.invoke(endpoint, "POST", body_str'
    ])
  })
})

describe('server address', () => {
  it('belongs to each client', () => {
    assertOrder(header, [
      '#include <atomic>',
      '#include <string>',
      '#include "net/http_client.h"',
      'struct http_client : epee::net_utils::http::http_simple_client_template<',
      'std::string nym_base_url;',
      'std::atomic<bool> server_bound{false};',
      'void bind_server(http_client& client, epee::net_utils::http::url_content& url);'
    ])
  })

  it('is built from a usable scheme, host and named port', () => {
    assertOrder(bind, [
      'client.nym_base_url.clear();',
      'boost::algorithm::trim(url.schema);',
      'boost::algorithm::to_lower(url.schema);',
      'const bool valid_scheme = url.schema == "http" || url.schema == "https";',
      'const bool valid_host = !url.host.empty() &&',
      'url.host.find_first_of("@#?\\\\ \\t\\n\\v\\f\\r") == std::string::npos;',
      "const bool valid_path = url.uri.empty() || url.uri.front() == '/';",
      'if (valid_scheme && valid_host && valid_path)',
      "const bool is_ipv6 = url.host.find(':') != std::string::npos;",
      'std::string base = url.schema + "://";',
      'base += is_ipv6 ? "[" + url.host + "]" : url.host;',
      'if (url.port) base += ":" + std::to_string(url.port);',
      'client.nym_base_url = std::move(base);',
      'client.server_bound = true;'
    ])
  })

  it('starts the request URL, and has to be set', () => {
    assertOrder(invoke, [
      'real = std::string{prefix} + std::string{endpoint};',
      'endpoint = real;',
      'if (nym_enabled) {',
      'const std::string& base = client.nym_base_url;',
      'if (base.empty()) return {error::no_response};',
      'std::string path(endpoint.data(), endpoint.size());',
      "if (path.empty() || path.front() != '/') path.insert(path.begin(), '/');",
      'const std::string url = base + path;',
      'nymfetch::performFetch(\n          url, "POST",',
      'if (!client.is_connected())'
    ])
  })

  it('is set right after the address is parsed', () => {
    const wallet = patchWalletCpp(walletCpp.join(''))
    assert.ok(
      wallet.includes(
        walletCpp[1] + '      rpc::bind_server(data_->client, url);'
      )
    )
    const manager = patchWalletManagerCpp(walletManagerCpp.join(''))
    assert.ok(
      manager.includes(
        walletManagerCpp[1] + '        rpc::bind_server(client_, url);'
      )
    )
  })

  it('is set before the refresh thread changes any state', () => {
    const wallet = patchWalletCpp(walletCpp.join(''))
    assertOrder(wallet.slice(wallet.indexOf('void wallet::startRefresh()')), [
      'if (!data_->client.server_bound)\n      return;',
      'lock{thread_sync_}',
      'old_state = thread_state_;'
    ])
  })
})

describe('choice of Nym', () => {
  it('belongs to each client', () => {
    assertOrder(header, [
      'struct http_client :',
      'bool waits_for_nym = false;',
      '};'
    ])
  })

  it('is taken from the opening wallet before the client is ready', () => {
    assertOrder(bind, [
      'client.waits_for_nym = nymfetch::isOpeningWaiting();',
      'client.server_bound = true;'
    ])
  })

  it('is checked with a single reading, before any route', () => {
    assert.equal(invoke.split('isEnabled()').length - 1, 1)
    assertOrder(invoke, [
      'const bool nym_enabled = nymfetch::isEnabled();',
      'if (client.waits_for_nym && !nym_enabled) return {error::no_response};',
      'if (nym_enabled) {',
      'nymfetch::performFetch(',
      'client.is_connected()',
      'client.connect('
    ])
    assert.equal(invoke.split('client.is_connected()').length - 1, 1)
  })
})
