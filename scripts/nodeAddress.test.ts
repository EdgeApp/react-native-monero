/* eslint-disable @typescript-eslint/no-floating-promises -- node:test waits for its own suites */

import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'

import {
  type CompiledProgram,
  compileProgram,
  skipWithoutCompiler
} from './utils/compileProgram'

// Prints one line for each address on the command line:
const program = `#include <iostream>
#include "node-address.hpp"

int main(int argc, char** argv) {
  for (int i = 1; i < argc; ++i)
    std::cout << (isUsableNodeAddress(argv[i]) ? "true" : "false") << "\\n";
}
`

const usable = [
  'http://node.example.com',
  'http://node.example.com/',
  'https://node.example.com:18081',
  'https://node.example.com:18081/path',
  'node.example.com',
  'node.example.com:18081',
  'node.example.com/path',
  '192.0.2.1:18081',
  'http://[2001:db8::1]:18081',
  '[2001:db8::1]:18081',
  // After the host, these characters are not part of it:
  'http://node.example.com/@',
  'http://node.example.com:18081/a@b',
  'node.example.com/a@b',
  'http://node.example.com/a?b#c d\\e',
  'http://node.example.com:18081 '
]

const notUsable = [
  'http://name@node.example.com',
  'http://name:word@node.example.com:18081',
  'http://name:word@node.example.com/path',
  'http://node.example.com:18081@name',
  'name@node.example.com',
  'name:word@node.example.com:18081',
  'name@node.example.com/path',
  'http://name@[2001:db8::1]:18081',
  'http://node.example.com#:18081',
  'http://node.example.com?:18081',
  'http://node.example.com\\:18081',
  'http://node.example.com :18081',
  'http://node.example.com\t:18081',
  'http://node.example.com\n',
  'http:// node.example.com',
  'node.example.com#',
  'http://[2001:db8::1#]:18081'
]

describe('isUsableNodeAddress', { skip: skipWithoutCompiler }, () => {
  let compiled: CompiledProgram | undefined

  before(() => {
    compiled = compileProgram(program)
  })

  after(() => {
    compiled?.remove()
  })

  const check = (addresses: string[]): Array<[string, string | undefined]> => {
    const lines = compiled?.run(addresses) ?? []
    return addresses.map((address, i) => [address, lines[i]])
  }

  it('accepts a plain host', () => {
    assert.deepEqual(
      check(usable),
      usable.map(address => [address, 'true'])
    )
  })

  it('refuses other characters in the host', () => {
    assert.deepEqual(
      check(notUsable),
      notUsable.map(address => [address, 'false'])
    )
  })
})
