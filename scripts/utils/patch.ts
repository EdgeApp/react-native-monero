/**
 * Replaces `anchor`, which must occur exactly once in `source`.
 * The replacement is inserted literally, so `$&` has no special meaning.
 */
export function replaceOnce(
  source: string,
  name: string,
  anchor: string,
  replacement: string
): string {
  const parts = source.split(anchor)
  if (parts.length !== 2) {
    throw new Error(
      `Patch "${name}" must match the pinned source exactly once, but matched ${
        parts.length - 1
      } times`
    )
  }
  return parts.join(replacement)
}
