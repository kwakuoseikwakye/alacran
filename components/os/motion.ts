/**
 * The frame's few moving moments, kept in one place. Each is decoration on
 * top of a change that has already happened, so each one finishes quickly,
 * swallows its own failures, and does nothing when the person has asked for
 * reduced motion.
 */

export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return true
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches
}

/**
 * A copy of the approved card shrinks into the sidebar's waiting count,
 * which pops as it lands. Plays after the approval is saved; resolves at once
 * with no card, no count on screen, or reduced motion.
 */
export function flyToApprovals(from: Element | null): Promise<void> {
  if (!from || prefersReducedMotion()) return Promise.resolve()
  const target = document.querySelector("[data-approvals-badge]")
  if (!target) return Promise.resolve()
  try {
    const start = from.getBoundingClientRect()
    const end = target.getBoundingClientRect()
    const ghost = from.cloneNode(true) as HTMLElement
    Object.assign(ghost.style, {
      position: "fixed",
      left: `${start.left}px`,
      top: `${start.top}px`,
      width: `${start.width}px`,
      height: `${start.height}px`,
      margin: "0",
      zIndex: "80",
      overflow: "hidden",
      pointerEvents: "none",
      borderRadius: "8px",
      background: "var(--surface-2)",
    })
    document.body.appendChild(ghost)
    const dx = end.left + end.width / 2 - (start.left + start.width / 2)
    const dy = end.top + end.height / 2 - (start.top + start.height / 2)
    const flight = ghost.animate(
      [
        { transform: "translate(0, 0) scale(1)", opacity: 1 },
        { transform: `translate(${dx * 0.55}px, ${dy * 0.55 - 18}px) scale(0.4)`, opacity: 0.9, offset: 0.55 },
        { transform: `translate(${dx}px, ${dy}px) scale(0.05)`, opacity: 0 },
      ],
      { duration: 720, easing: "cubic-bezier(.5, 0, .2, 1)" }
    )
    return flight.finished
      .then(() => {
        target.animate([{ transform: "scale(1)" }, { transform: "scale(1.3)" }, { transform: "scale(1)" }], {
          duration: 460,
          easing: "cubic-bezier(.2, .8, .2, 1)",
        })
      })
      .catch(() => {})
      .finally(() => ghost.remove())
  } catch {
    return Promise.resolve()
  }
}

/** The sparks' colours: the app's own accents, so a burst reads as the app's and not a party favour. */
const SPARK_COLOURS = ["var(--brand)", "var(--success)", "var(--warning)", "var(--accent)"]
/** Each leg of a flight eases on its own: one easing over the whole flight spent the bright middle in a blink. */
const OUT = "cubic-bezier(.2, .8, .2, 1)"

/**
 * A small burst out of `from`'s centre: the glyph (a reaction's emoji) rises and fades while seven sparks fly
 * outward and slow down, like the confetti when something lands in the owner's reference video (2026-12-18). Plays
 * after the change it celebrates has been made; never throws; nothing at all under reduced motion.
 */
export function burst(from: Element | null, glyph?: string): Promise<void> {
  if (!from || prefersReducedMotion()) return Promise.resolve()
  try {
    const box = from.getBoundingClientRect()
    const x = box.left + box.width / 2
    const y = box.top + box.height / 2
    const piece = (text: string, size: number) => {
      const el = document.createElement("span")
      el.setAttribute("aria-hidden", "true")
      el.textContent = text
      Object.assign(el.style, {
        position: "fixed", left: `${x}px`, top: `${y}px`, zIndex: "90", pointerEvents: "none",
        fontSize: `${size}px`, lineHeight: "1", translate: "-50% -50%",
      })
      document.body.appendChild(el)
      return el
    }
    const flights: Promise<unknown>[] = []
    const SPARKS = 7
    for (let i = 0; i < SPARKS; i++) {
      const el = piece("✦", 12 + (i % 3) * 4)
      el.style.color = SPARK_COLOURS[i % SPARK_COLOURS.length]
      const angle = (i / SPARKS) * Math.PI * 2 - Math.PI / 2 + (i % 2 ? 0.25 : -0.15)
      const reach = 40 + (i % 3) * 14
      const dx = Math.cos(angle) * reach
      const dy = Math.sin(angle) * reach
      flights.push(
        el
          .animate(
            [
              { transform: "translate(0, 0) scale(.3) rotate(0deg)", opacity: 0, easing: OUT },
              { transform: `translate(${dx * 0.7}px, ${dy * 0.7}px) scale(1) rotate(90deg)`, opacity: 1, offset: 0.35, easing: "ease-in" },
              { transform: `translate(${dx}px, ${dy + 6}px) scale(.4) rotate(160deg)`, opacity: 0 },
            ],
            // Slow enough to see (owner, 2026-12-18: "too fast to see"): the first cut was over in about half a second.
            { duration: 900 + i * 30 }
          )
          .finished.catch(() => {})
          .finally(() => el.remove())
      )
    }
    if (glyph) {
      const el = piece(glyph, 22)
      flights.push(
        el
          .animate(
            [
              { transform: "translateY(0) scale(.6)", opacity: 0, easing: OUT },
              { transform: "translateY(-14px) scale(1.5)", opacity: 1, offset: 0.3, easing: "ease-in" },
              { transform: "translateY(-34px) scale(1.1)", opacity: 0 },
            ],
            { duration: 1000 }
          )
          .finished.catch(() => {})
          .finally(() => el.remove())
      )
    }
    return Promise.all(flights).then(() => {})
  } catch {
    return Promise.resolve()
  }
}

type ClickLike = { button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }

/**
 * Whether a sidebar click should blend into the next page. Not for a modified
 * click (a new tab or window is the browser's), and not for the page already
 * on screen: a blend waits for the URL to change, and that one never would.
 */
export function shouldBlend(click: ClickLike, isCurrentPage: boolean): boolean {
  if (isCurrentPage) return false
  return click.button === 0 && !click.metaKey && !click.ctrlKey && !click.shiftKey && !click.altKey
}

type AnchorLike = { href: string; target: string; download: boolean }
type Here = { origin: string; pathname: string }

/**
 * Where a link inside a page goes, when that click should blend like a sidebar
 * click; null to leave it to the browser and Next. Only a move to another
 * page: not another site, a new tab, a download, an API route, or a link that
 * changes only the query or hash (a panel opening, earlier messages) on the
 * page already on screen — those keep their place and must not blend.
 */
export function blendablePath(a: AnchorLike, here: Here): string | null {
  if ((a.target && a.target !== "_self") || a.download) return null
  let url: URL
  try {
    url = new URL(a.href, here.origin)
  } catch {
    return null
  }
  if (url.origin !== here.origin || url.pathname.startsWith("/api/") || url.pathname === here.pathname) return null
  return url.pathname + url.search + url.hash
}

type DocumentWithTransitions =Document & { startViewTransition?: (update: () => Promise<void>) => unknown }

let finishBlend: (() => void) | null = null
/** Most pages arrive in well under this; 1.5s here once read as the app hanging on a click (2026-12-11). */
export const BLEND_WAIT_MS = 300

/**
 * Navigate with the page blending into the next one rather than jumping.
 * The browser holds a snapshot of the old page until the new one has
 * rendered — `blendArrived` is called from the sidebar when the pathname
 * changes — or for BLEND_WAIT_MS at most: the window is frozen meanwhile, so a
 * slow page is shown arriving late rather than holding everything still.
 * Falls straight through to `go` where View Transitions or motion are absent.
 */
export function blendTo(href: string, go: (href: string) => void) {
  const doc = document as DocumentWithTransitions
  if (!doc.startViewTransition || prefersReducedMotion()) {
    go(href)
    return
  }
  doc.startViewTransition(
    () =>
      new Promise<void>((resolve) => {
        finishBlend = resolve
        go(href)
        setTimeout(resolve, BLEND_WAIT_MS)
      })
  )
}

export function blendArrived() {
  finishBlend?.()
  finishBlend = null
}
