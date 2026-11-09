/**
 * Scrolls the element the URL's hash names into view. Preferences scrolls in
 * an inner container, where neither a full load nor a client navigation to
 * `/system/settings#voice` lands on the section by itself. `scrollIntoView`
 * scrolls every scrolling ancestor and honours the section's
 * `scroll-margin-top`, so the heading clears the toolbar.
 */
export function scrollToHash(
  win: { location: { hash: string }; matchMedia?: (query: string) => { matches: boolean } },
  doc: { getElementById: (id: string) => { scrollIntoView: (opts: ScrollIntoViewOptions) => void } | null }
): boolean {
  let id: string
  try {
    id = decodeURIComponent(win.location.hash.slice(1))
  } catch {
    return false
  }
  const el = id ? doc.getElementById(id) : null
  if (!el) return false
  const reduce = win.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false
  el.scrollIntoView({ block: "start", behavior: reduce ? "auto" : "smooth" })
  return true
}
