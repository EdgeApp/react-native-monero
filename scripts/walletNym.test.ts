/* eslint-disable @typescript-eslint/no-floating-promises -- node:test waits for its own suites */

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'

import { CppBridge } from '../src/CppBridge'
import { assertOrder } from './utils/assertOrder'
import {
  type CompiledProgram,
  compileProgram,
  skipWithoutCompiler
} from './utils/compileProgram'

// A line of `print` has a name, then isOpeningWithNym and isOpeningWaiting with
// Nym off, then the same two with Nym on. A line of `refuse` is the error, and
// an "address" line has isOpeningAddressUsable:
const program = `#include <iostream>
#include "wallet-nym.hpp"

static WalletNymChoices choices;

static void print(const char* name) {
  std::cout << name;
  for (const bool enabled : {false, true}) {
    nymfetch::setEnabled(enabled);
    std::cout << " " << nymfetch::isOpeningWithNym() << " "
              << nymfetch::isOpeningWaiting();
  }
  std::cout << "\\n";
}

static void open(const char* name, const char* walletId) {
  const OpeningGuard guard(true, choices.find(walletId));
  print(name);
}

static void refuse(const char* useNym) {
  try {
    choices.set("wallet-1", useNym);
    std::cout << "accepted\\n";
  } catch (const std::runtime_error& error) {
    std::cout << error.what() << "\\n";
  }
}

int main() {
  std::cout << std::boolalpha;
  open("undeclared", "wallet-1");
  choices.set("wallet-1", "true");
  open("with", "wallet-1");
  print("closed");
  open("again", "wallet-1");
  open("other", "wallet-2");
  choices.set("wallet-2", "false");
  open("without", "wallet-2");
  open("first", "wallet-1");

  refuse("");
  refuse("yes");
  open("kept", "wallet-1");

  choices.set("wallet-1", "false");
  open("latest", "wallet-1");

  try {
    const OpeningGuard guard(false, nymfetch::OpeningChoice::withNym);
    std::cout << "address " << nymfetch::isOpeningAddressUsable() << "\\n";
    throw std::runtime_error("No open");
  } catch (const std::runtime_error&) {
    print("failed");
    std::cout << "address " << nymfetch::isOpeningAddressUsable() << "\\n";
  }
}
`

const FOLLOWS = 'false false true false'
const WITH_NYM = 'true true true true'
const WITHOUT_NYM = 'false false false false'

describe('choice of the opening wallet', { skip: skipWithoutCompiler }, () => {
  let compiled: CompiledProgram | undefined
  let lines: string[] = []

  before(() => {
    compiled = compileProgram(program, ['nym-fetch.cpp'])
    lines = compiled.run()
  })

  after(() => {
    compiled?.remove()
  })

  it('follows whether Nym is on when nothing is declared', () => {
    assert.equal(lines[0], `undeclared ${FOLLOWS}`)
  })

  it('uses Nym and waits for it when declared with Nym', () => {
    assert.equal(lines[1], `with ${WITH_NYM}`)
  })

  it('ends with the opening, and is there for the next one', () => {
    assert.equal(lines[2], `closed ${FOLLOWS}`)
    assert.equal(lines[3], `again ${WITH_NYM}`)
  })

  it('belongs to one wallet', () => {
    assert.equal(lines[4], `other ${FOLLOWS}`)
    assert.equal(lines[5], `without ${WITHOUT_NYM}`)
    assert.equal(lines[6], `first ${WITH_NYM}`)
  })

  it('stays the same after a refused value', () => {
    const message = 'Invalid useNym: must be true or false'
    assert.deepEqual(lines.slice(7, 9), [message, message])
    assert.equal(lines[9], `kept ${WITH_NYM}`)
  })

  it('is the latest one', () => {
    assert.equal(lines[10], `latest ${WITHOUT_NYM}`)
  })

  it('ends with an opening that fails', () => {
    assert.deepEqual(lines.slice(11), [
      'address false',
      `failed ${FOLLOWS}`,
      'address true'
    ])
  })
})

describe('setWalletNym', () => {
  const source = readFileSync(
    join(__dirname, '../src/monero-wrapper/monero-methods.cpp'),
    'utf8'
  )

  /** The text of one native method. */
  const methodBody = (name: string): string => {
    const start = source.indexOf(`\nstd::string ${name}(`)
    assert.ok(start >= 0, `${name} is there`)
    return source.slice(start, source.indexOf('\n}\n', start))
  }

  it('sends the wallet and its choice', async () => {
    const calls: Array<[string, string[]]> = []
    const bridge = new CppBridge({
      callMonero: async (name, jsonArguments) => {
        calls.push([name, jsonArguments])
        return 'ok'
      },
      methodNames: ['setWalletNym'],
      documentDirectory: '/documents'
    })
    await bridge.setWalletNym('wallet-1', true)
    await bridge.setWalletNym('wallet-2', false)
    assert.deepEqual(calls, [
      ['setWalletNym', ['wallet-1', 'true']],
      ['setWalletNym', ['wallet-2', 'false']]
    ])
  })

  it('is a native method with two arguments', () => {
    const table = source.slice(source.indexOf('moneroMethods[] = {'))
    assert.ok(table.includes('{ "setWalletNym", 2, setWalletNym },'))
  })

  it('checks the wallet before it stores the choice', () => {
    assertOrder(methodBody('setWalletNym'), [
      'requireSafeWalletId(walletId);',
      'g_walletNym.set(walletId, args[1]);'
    ])
  })

  it('hands the choice over before the wallet is made', () => {
    assertOrder(methodBody('openWallet'), [
      'const OpeningGuard openingGuard(',
      'isLws || isUsableNodeAddress(daemonAddress),',
      'g_walletNym.find(walletId));',
      'manager->'
    ])
    // Nothing makes a wallet before the guard:
    const [before] = methodBody('openWallet').split('const OpeningGuard')
    assert.ok(!/manager->(open|recovery|create)/.test(before))
  })

  it('leaves the choice when a wallet closes or is deleted', () => {
    for (const name of ['closeWallet', 'deleteWallet']) {
      assert.ok(!methodBody(name).includes('g_walletNym'), name)
    }
  })
})
