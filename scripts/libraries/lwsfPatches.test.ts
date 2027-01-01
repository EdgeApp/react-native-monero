/* eslint-disable @typescript-eslint/no-floating-promises -- node:test waits for its own suites */

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { patchRpcCpp } from './lwsfPatches'

// Each source is a list of short excerpts of the pinned lwsf file. The ones
// at odd positions are the anchors of the patches:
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

const patches = {
  patchRpcCpp: { patch: patchRpcCpp, parts: rpcCpp }
}

/** Asserts that the texts occur in `source`, in this order. */
function assertOrder(source: string, texts: string[]): void {
  let last = -1
  for (const text of texts) {
    const index = source.indexOf(text, last + 1)
    assert.ok(index > last, `"${text}" is missing or out of order`)
    last = index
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

// The patched source, in the parts that the tests below read:
const rpc = patchRpcCpp(rpcCpp.join(''))
const invoke = rpc.slice(rpc.indexOf('expect<std::string> invoke_payload('))

describe('light wallet setting', () => {
  it('goes into the body of each request', () => {
    assertOrder(invoke, [
      'if (!key.empty()) {',
      '\\"api_key\\":\\"" + key + "\\"}";',
      'nymfetch::performFetch(',
      'client.invoke(endpoint, "POST", body_str'
    ])
  })
})

describe('request over Nym', () => {
  it('comes before the socket connect', () => {
    assertOrder(invoke, [
      'if (nymfetch::isEnabled()) {',
      'const std::string url = base + path;',
      'nymfetch::performFetch(\n          url, "POST",',
      'if (!client.is_connected())'
    ])
  })
})
