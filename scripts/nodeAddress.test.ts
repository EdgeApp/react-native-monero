/* eslint-disable @typescript-eslint/no-floating-promises -- node:test waits for its own suites */

import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'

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

const hasCompiler = spawnSync('c++', ['--version']).status === 0
const skip = hasCompiler ? false : 'No C++ compiler named c++ was found'

describe('isUsableNodeAddress', { skip }, () => {
  let directory = ''
  let binary = ''

  before(() => {
    directory = mkdtempSync(join(tmpdir(), 'node-address-'))
    binary = join(directory, 'check')
    const source = join(directory, 'check.cpp')
    writeFileSync(source, program)
    execFileSync('c++', [
      '-std=c++17',
      `-I${join(__dirname, '../src/monero-wrapper')}`,
      '-o',
      binary,
      source
    ])
  })

  after(() => {
    rmSync(directory, { force: true, recursive: true })
  })

  const check = (addresses: string[]): Array<[string, string]> => {
    const lines = execFileSync(binary, addresses, { encoding: 'utf8' })
      .trim()
      .split('\n')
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
