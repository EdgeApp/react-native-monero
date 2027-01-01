/* eslint-disable @typescript-eslint/no-floating-promises -- node:test waits for its own suites */

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { patchHttpCpp } from './moneroPatches'

// Short excerpts of the pinned monero/src/net/http.cpp:
const include = '#include "socks_connect.h"'
const factory = `std::unique_ptr<epee::net_utils::http::abstract_http_client> client_factory::create()
{
  return std::unique_ptr<epee::net_utils::http::abstract_http_client>(new client());
}`
const httpCpp = `#include "parse.h"
${include}

namespace net
{
${factory}
}
`

describe('patchHttpCpp', () => {
  const patched = patchHttpCpp(httpCpp)

  it('throws when an anchor is missing or repeated', () => {
    for (const anchor of [include, factory]) {
      assert.throws(
        () => patchHttpCpp(httpCpp.replace(anchor, '')),
        /http\.cpp/
      )
      assert.throws(() => patchHttpCpp(httpCpp + anchor), /http\.cpp/)
    }
  })

  it('uses the host and port of each client', () => {
    for (const line of [
      'const bool use_https = m_use_https || m_port == "443";',
      'std::string base = use_https ? "https://" : "http://";',
      'if (!m_port.empty()) base += ":" + m_port;',
      'std::string path(uri.data(), uri.size());',
      "if (path.empty() || path.front() != '/') path.insert(path.begin(), '/');",
      'const std::string url = base + path;'
    ]) {
      assert.ok(patched.includes(`    ${line}\n`), line)
    }
  })

  it('puts brackets around an IPv6 host', () => {
    assert.ok(
      patched.includes(
        "const bool is_ipv6 = m_host.find(':') != std::string::npos;"
      )
    )
    assert.ok(
      patched.includes('base += is_ipv6 ? "[" + m_host + "]" : m_host;')
    )
  })

  it('checks the address before it sends a request', () => {
    assert.ok(
      patched.includes(`explicit NymHttpClient(bool address_usable)
      : m_address_usable(address_usable) {}`)
    )
    const check = patched.indexOf(
      'if (!m_address_usable || m_host.empty()) return false;'
    )
    assert.ok(check > 0)
    assert.ok(check < patched.indexOf('nymfetch::performFetch('))
  })

  it('creates the client with the address check of the opening wallet', () => {
    const create = patched.slice(patched.indexOf('client_factory::create()'))
    assert.ok(create.includes('if (nymfetch::isEnabled())'))
    assert.ok(
      create.includes('NymHttpClient(nymfetch::isOpeningAddressUsable())')
    )
    assert.ok(create.includes('(new client());'))
  })
})
