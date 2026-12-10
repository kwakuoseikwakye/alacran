/**
 * A company-file value that says nothing yet: empty, or a `<<TODO…>>` marker.
 *
 * Node-free on purpose: the Save card and the chat tips read it in the browser,
 * where "Not filled in yet" replaces the raw marker. Every unfilled form counts
 * as the same value, so a file that went from `<<TODO>>` to `<<TODO: hint>>`
 * has not "changed" under a pending save.
 */
export function isUnfilled(value: unknown): boolean {
  if (value === null || value === undefined) return true
  const text = String(value).trim()
  return text === "" || /^<<TODO[\s\S]*>>$/.test(text)
}
