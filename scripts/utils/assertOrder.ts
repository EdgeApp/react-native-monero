import assert from 'node:assert/strict'

/** Asserts that the texts occur in `source`, in this order. */
export function assertOrder(source: string, texts: string[]): void {
  let last = -1
  for (const text of texts) {
    const index = source.indexOf(text, last + 1)
    assert.ok(index > last, `"${text}" is missing or out of order`)
    last = index
  }
}
