import { describe, it, expect, vi, afterEach } from "vitest"
import { blendablePath, burst, flyToApprovals, prefersReducedMotion, shouldBlend } from "./motion"

// The flight plays after an approval has already been saved. Whatever the
// page looks like, it has to finish quickly and quietly — never throw, never
// hang the list that is waiting to drop the approved card.
describe("flyToApprovals", () => {
  afterEach(() => vi.unstubAllGlobals())

  it("does nothing without a card to fly", async () => {
    await expect(flyToApprovals(null)).resolves.toBeUndefined()
  })

  it("skips the flight when the person asked for reduced motion", async () => {
    const appendChild = vi.fn()
    vi.stubGlobal("window", { matchMedia: () => ({ matches: true }) })
    vi.stubGlobal("document", { querySelector: () => ({}), body: { appendChild } })
    await expect(flyToApprovals({} as Element)).resolves.toBeUndefined()
    expect(appendChild).not.toHaveBeenCalled()
  })

  it("skips the flight when the sidebar has no count to fly into", async () => {
    const appendChild = vi.fn()
    vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) })
    vi.stubGlobal("document", { querySelector: () => null, body: { appendChild } })
    await expect(flyToApprovals({} as Element)).resolves.toBeUndefined()
    expect(appendChild).not.toHaveBeenCalled()
  })
})

describe("prefersReducedMotion", () => {
  afterEach(() => vi.unstubAllGlobals())

  it("reads the OS setting, and treats a page with no window as reduced", () => {
    vi.stubGlobal("window", { matchMedia: (q: string) => ({ matches: q === "(prefers-reduced-motion: reduce)" }) })
    expect(prefersReducedMotion()).toBe(true)
    vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) })
    expect(prefersReducedMotion()).toBe(false)
    vi.stubGlobal("window", undefined)
    expect(prefersReducedMotion()).toBe(true)
  })
})

describe("shouldBlend", () => {
  const plain = { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false }

  it("blends a plain click to another page", () => {
    expect(shouldBlend(plain, false)).toBe(true)
  })

  // A blend waits for the URL to change. Clicking the page you are already on
  // never changes it, so the window would sit frozen until the timeout.
  it("never blends a click on the page you are already on", () => {
    expect(shouldBlend(plain, true)).toBe(false)
  })

  it("leaves new-tab and new-window clicks to the browser", () => {
    for (const key of ["metaKey", "ctrlKey", "shiftKey", "altKey"] as const) expect(shouldBlend({ ...plain, [key]: true }, false)).toBe(false)
    expect(shouldBlend({ ...plain, button: 1 }, false)).toBe(false)
  })
})

// 2026-12-11, "it runs slow when you click": a loading.tsx skeleton made every click inside the app wait at
// least 300ms (React 19 holds a Suspense fallback that long once shown) on pages that arrive in under 100ms.
describe("a click lands as soon as the page does", () => {
  it("no route has a loading.tsx skeleton", async () => {
    const { readdir } = await import("node:fs/promises")
    const files = (await readdir("app", { recursive: true })) as string[]
    expect(files.filter((f) => f.endsWith("loading.tsx"))).toEqual([])
  })

  it("the blend never freezes the window for long", async () => {
    const { BLEND_WAIT_MS } = await import("./motion")
    expect(BLEND_WAIT_MS).toBeLessThanOrEqual(300)
  })
})

// Links inside pages blend like the sidebar's rows, but only when they move to another page of the app.
describe("blendablePath", () => {
  const here = { origin: "http://127.0.0.1:3000", pathname: "/c/acme/chat" }
  const link = (href: string, extra: Partial<{ target: string; download: boolean }> = {}) => ({ href, target: "", download: false, ...extra })

  it("blends a move to another page of the app, keeping its query and hash", () => {
    expect(blendablePath(link("http://127.0.0.1:3000/c/acme/files?x=1#top"), here)).toBe("/c/acme/files?x=1#top")
    expect(blendablePath(link("/settings"), here)).toBe("/settings")
  })

  it("leaves another site, a new tab, a download and an API route to the browser", () => {
    expect(blendablePath(link("https://example.com/"), here)).toBeNull()
    expect(blendablePath(link("/settings", { target: "_blank" }), here)).toBeNull()
    expect(blendablePath(link("/c/acme/export", { download: true }), here)).toBeNull()
    expect(blendablePath(link("/api/files/x"), here)).toBeNull()
  })

  // A panel opening or "earlier messages" changes only the query, keeps its scroll, and must not blend the page.
  it("never blends a link that stays on the page on screen", () => {
    expect(blendablePath(link("/c/acme/chat?skills=1"), here)).toBeNull()
    expect(blendablePath(link("/c/acme/chat#end"), here)).toBeNull()
  })

  it("keeps an explicit same-tab target", () => {
    expect(blendablePath(link("/settings", { target: "_self" }), here)).toBe("/settings")
  })
})

// The little celebration when you react or approve: decoration on a change already made, so it must never throw,
// and it sends a fixed handful of pieces that remove themselves.
describe("burst", () => {
  afterEach(() => vi.unstubAllGlobals())
  const fakeDocument = () => {
    const pieces: Array<{ style: Record<string, string>; textContent: string; remove: ReturnType<typeof vi.fn>; animate: ReturnType<typeof vi.fn> }> = []
    const finish = { finished: Promise.resolve() }
    const doc = {
      createElement: () => {
        const el = { style: {} as Record<string, string>, textContent: "", setAttribute: vi.fn(), remove: vi.fn(), animate: vi.fn(() => finish) }
        pieces.push(el)
        return el
      },
      body: { appendChild: vi.fn() },
    }
    return { doc, pieces }
  }
  const from = { getBoundingClientRect: () => ({ left: 100, top: 50, width: 20, height: 20 }) } as unknown as Element

  it("does nothing without an element, or when the person asked for reduced motion", async () => {
    await expect(burst(null)).resolves.toBeUndefined()
    const { doc } = fakeDocument()
    vi.stubGlobal("window", { matchMedia: () => ({ matches: true }) })
    vi.stubGlobal("document", doc)
    await burst(from, "👍")
    expect(doc.body.appendChild).not.toHaveBeenCalled()
  })

  it("flies a handful of pieces out of the element's centre, hidden from screen readers, and cleans them up", async () => {
    const { doc, pieces } = fakeDocument()
    vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) })
    vi.stubGlobal("document", doc)
    await burst(from, "🎉")
    expect(pieces.length).toBeGreaterThanOrEqual(6)
    expect(pieces.length).toBeLessThanOrEqual(12)
    expect(pieces.some((p) => p.textContent === "🎉")).toBe(true)
    for (const p of pieces) {
      expect(p.style.left).toBe("110px")
      expect(p.style.top).toBe("60px")
      expect(p.style.pointerEvents).toBe("none")
      expect(p.remove).toHaveBeenCalled()
    }
  })

  it("swallows a failure: the reaction it decorates has already happened", async () => {
    vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) })
    vi.stubGlobal("document", { createElement: () => { throw new Error("no") }, body: { appendChild: vi.fn() } })
    await expect(burst(from)).resolves.toBeUndefined()
  })
})
