/* eslint-disable @typescript-eslint/no-floating-promises -- node:test waits for its own suites */

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { replaceOnce } from './patch'

describe('replaceOnce', () => {
  it('replaces a single match', () => {
    assert.equal(replaceOnce('a b c', 'letters', 'b', 'x'), 'a x c')
  })

  it('throws with the patch name when nothing matches', () => {
    assert.throws(
      () => replaceOnce('a b c', 'letters', 'd', 'x'),
      /"letters".*matched 0 times/
    )
  })

  it('throws with the patch name on two matches', () => {
    assert.throws(
      () => replaceOnce('a b b', 'letters', 'b', 'x'),
      /"letters".*matched 2 times/
    )
  })

  it('inserts the replacement literally', () => {
    assert.equal(
      replaceOnce('a b c', 'letters', 'b', "$& $1 $$ $' $`"),
      "a $& $1 $$ $' $` c"
    )
  })
})
