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
    assert.ok(patched.includes('if (!m_port.empty()) base += ":" + m_port;'))
    assert.ok(patched.includes('const std::string url = base + path;'))
  })

  it('creates the JS fetch client while Nym is on', () => {
    const create = patched.slice(patched.indexOf('client_factory::create()'))
    assert.ok(create.includes('if (nymfetch::isEnabled())'))
    assert.ok(create.includes('new rn_nym_http::NymHttpClient()'))
    assert.ok(create.includes('(new client());'))
  })
})
