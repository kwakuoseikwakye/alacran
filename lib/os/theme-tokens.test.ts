import { describe, it, expect } from "vitest"
import fs from "fs"
import path from "path"

const css = fs.readFileSync(path.join(process.cwd(), "app/globals.css"), "utf-8")

/** The declarations of the first rule whose selector is exactly `selector`. */
function block(selector: string): string {
  const start = css.indexOf(`${selector} {`)
  return start < 0 ? "" : css.slice(start, css.indexOf("\n}", start))
}

const DARK: Record<string, string> = {
  "--bg": "#1c1c1f",
  "--bg-2": "#202024",
  "--surface": "#232327",
  "--surface-2": "#2a2a2f",
  "--surface-3": "#333339",
  "--border": "#2e2e33",
  "--border-strong": "#3d3d44",
  "--text": "#f4f4f5",
  "--text-2": "#b4b4bd",
  "--text-3": "#92929c",
  "--accent": "#f4f4f5",
  "--accent-2": "#d4d4d8",
  "--accent-ink": "#18181b",
  "--marker": "#ff2e43",
  "--focus": "#ff5a6b",
}

describe("design tokens in globals.css", () => {
  it("is dark only: one :root, no theme overrides", () => {
    expect(css).not.toMatch(/data-theme=/)
    for (const [name, value] of Object.entries(DARK)) expect(block(":root")).toContain(`${name}: ${value};`)
  })

  // The primitives' dark: utilities were dead (no .dark class), and a bare `border` was currentColor.
  it("applies dark: utilities always, and borders default to the border token", () => {
    expect(css).toContain("@custom-variant dark (&);")
    expect(css).toMatch(/\*, ::after, ::before, ::backdrop, ::file-selector-button \{ border-color: var\(--border\); \}/)
  })

  it("keeps the main button neutral and the brand red for markers and focus", () => {
    expect(block(":root")).toContain("--primary: var(--accent);")
    expect(block(":root")).toContain("--brand: #e11d35;")
    expect(block(":root")).toContain("--ring: var(--focus);")
  })

  it("has three radii and the system font for everything but code", () => {
    expect(block(":root")).toContain("--r-control: 8px;")
    expect(block(":root")).toContain("--r-panel: 14px;")
    expect(block(":root")).toContain("--r-pill: 999px;")
    expect(block(":root")).toMatch(/--typeface-body: -apple-system, BlinkMacSystemFont/)
    expect(block(":root")).toMatch(/--typeface-mono: var\(--font-mono-face\)/)
  })

  // With a neutral primary, dark mode's primary is near-white, so selected text
  // painted #fff on var(--primary) was white on white.
  it("never paints selected text white on the primary colour", () => {
    expect(css).not.toMatch(/::selection\s*\{[^}]*background:\s*var\(--primary\)/)
  })

  it("declares the sidebar layout variable", () => {
    expect(css).toContain("--sidebar-w: 232px")
  })

  it("maps os-* utility tokens in @theme inline", () => {
    expect(css).toContain("--color-os-bg: var(--bg)")
    expect(css).toContain("--color-os-bg2: var(--bg-2)")
    expect(css).toContain("--color-os-surface: var(--surface)")
    expect(css).toContain("--color-os-surface2: var(--surface-2)")
    expect(css).toContain("--color-os-surface3: var(--surface-3)")
    expect(css).toContain("--color-os-border: var(--border)")
    expect(css).toContain("--color-os-border-strong: var(--border-strong)")
    expect(css).toContain("--color-os-text: var(--text)")
    expect(css).toContain("--color-os-muted: var(--text-2)")
    expect(css).toContain("--color-os-dim: var(--text-3)")
    expect(css).toContain("--color-os-accent: var(--accent)")
    expect(css).toContain("--color-os-ok: var(--ok)")
    expect(css).toContain("--color-os-warn: var(--warn)")
    expect(css).toContain("--color-os-err: var(--err)")
  })
})

// Company profile, Tools and Routines: their helper text tells a person what to do, so it must pass AA (4.5:1),
// and the two cards sit on the same surface as their sibling cards.
/** WCAG relative luminance of an opaque colour, as `#rrggbb` or [r, g, b] in 0-255. */
const lum = (c: string | number[]) => {
  const rgb = typeof c === "string" ? [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)) : c
  const l = rgb.map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2]
}
const ratio = (a: string | number[], b: string | number[]) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }

describe("company profile Tools and Routines", () => {
  const page = fs.readFileSync(path.join(process.cwd(), "app/c/[companyId]/agents/page.tsx"), "utf-8")

  it("helper text is the readable tier at body size, on the sibling cards' surface", () => {
    const rule = block(".company-info-editor > section.company-info-assistant > p")
    expect(rule).toContain("color:var(--text-2)")
    expect(rule).toContain("font-size:14px")
    expect(ratio(DARK["--text-2"], DARK["--surface"])).toBeGreaterThanOrEqual(4.5)
    // No tinted surface of their own: the accent-mixed .company-info-ai background is for "Your AI" only.
    expect(page).toMatch(/<section id="tools" className="company-info-assistant">/)
    expect(page).toMatch(/<section id="routines" className="company-info-assistant">/)
    expect(css).not.toMatch(/section\.company-info-assistant\s*\{[^}]*background/)
  })
})

// ---- hover, focus and selected states stay readable (dark-hover-contrast) ----

/** The declarations of the single-line or multi-line rule whose selector is exactly `selector`. */
function decls(selector: string): string {
  const start = css.indexOf(`${selector} {`)
  expect(start, `rule ${selector}`).toBeGreaterThanOrEqual(0)
  return css.slice(start + selector.length, css.indexOf("}", start))
}
const prop = (rule: string, name: string) => rule.match(new RegExp(`(?:^|[;{\\s])${name}:\\s*([^;]+);`))?.[1].trim() ?? ""

type RGBA = [number, number, number, number]
const theme = css.slice(css.indexOf("@theme inline {"), css.indexOf("\n}", css.indexOf("@theme inline {")))
const root = block(":root")
/** A custom property's value: `--color-*` from `@theme inline`, everything else from `:root`. */
function varValue(name: string): string {
  const v = (name.startsWith("--color-") ? theme : root).match(new RegExp(`\\s${name}:\\s*([^;]+);`))?.[1]
  if (!v) throw new Error(`no ${name}`)
  return v.trim()
}
/** Resolve a CSS colour expression to sRGB + alpha, following var() chains. */
function resolve(expr: string): RGBA {
  expr = expr.trim()
  let m
  if ((m = expr.match(/^var\((--[\w-]+)\)$/))) return resolve(varValue(m[1]))
  if (expr === "white") return [255, 255, 255, 1]
  if (expr === "black") return [0, 0, 0, 1]
  if ((m = expr.match(/^#([0-9a-f]{6})$/i))) return [0, 2, 4].map((i) => parseInt(m![1].slice(i, i + 2), 16)).concat(1) as RGBA
  if ((m = expr.match(/^rgba?\(([^)]+)\)$/))) { const [r, g, b, a = "1"] = m[1].split(",").map((x) => x.trim()); return [+r, +g, +b, +a] }
  if ((m = expr.match(/^color-mix\(in srgb, (.+) (\d+)%, (transparent|black)\)$/))) {
    const [r, g, b, a] = resolve(m[1]); const p = +m[2] / 100
    return m[3] === "transparent" ? [r, g, b, a * p] : [r * p, g * p, b * p, 1]
  }
  throw new Error(`can't resolve ${expr}`)
}
/** A Tailwind colour utility (`dark:hover:bg-input/50`) to the colour it paints. */
function utility(cls: string): RGBA {
  const m = cls.split(":").pop()!.match(/^(?:bg|text)-([a-z-]+?)(?:\/(\d+))?$/)!
  const [r, g, b, a] = ["white", "black"].includes(m[1]) ? resolve(m[1]) : resolve(`var(--color-${m[1]})`)
  return [r, g, b, a * (m[2] ? +m[2] / 100 : 1)]
}
/** Paint `fill` over an opaque `base` (sRGB composite; Tailwind mixes in oklab, close enough for a guard). */
const over = (fill: RGBA, base: number[]) => fill.slice(0, 3).map((c, i) => c * fill[3] + base[i] * (1 - fill[3]))
const BASES = ["--bg", "--surface", "--surface-2"]
const read = (f: string) => fs.readFileSync(path.join(process.cwd(), f), "utf-8")

describe("quiet text and the system's own settings (apple-design pass)", () => {
  it("every text tone is readable on every surface text sits on", () => {
    for (const tone of ["--text", "--text-2", "--text-3"])
      for (const base of ["--sidebar-solid", "--bg", "--surface", "--surface-2"])
        expect(ratio(resolve(`var(${tone})`).slice(0, 3), resolve(`var(${base})`).slice(0, 3)), `${tone} on ${base}`).toBeGreaterThanOrEqual(4.5)
  })
  const media = (query: string) => {
    const at = css.indexOf(`@media (${query}) {`)
    return at < 0 ? "" : css.slice(at, css.indexOf("\n}", at))
  }
  it("Reduce transparency makes the glass solid", () => {
    expect(media("prefers-reduced-transparency: reduce")).toMatch(/--glass: var\(--[\w-]+\);/)
    expect(media("prefers-reduced-transparency: reduce")).toContain("backdrop-filter: none !important")
  })
  it("Increase contrast brightens quiet text and draws firmer edges", () => {
    const block = media("prefers-contrast: more")
    for (const t of ["--text-2", "--text-3", "--border"]) expect(block).toContain(`${t}:`)
  })
  it("one page-title style, shared by every page that has a title", () => {
    const at = css.indexOf(".dash-topbar h1, .company-info-editor > header h2, .company-picker-intro h1, .page-title {")
    expect(at).toBeGreaterThan(-1)
    expect(read("components/os/dashboard/page-header.tsx")).toContain("page-title")
  })
})

describe("hover and focus text contrast (AC13)", () => {
  const button = read("components/ui/button.tsx")
  const badge = read("components/ui/badge.tsx")
  const banner = read("components/update-banner.tsx")
  // [criterion, source, text utility, fill utility] — the fill the cascade really paints in that state.
  const rows: [string, string, string, string][] = [
    ["AC3 default hover", button, "text-primary-foreground", "hover:bg-primary/90"],
    ["AC3 secondary hover", button, "text-secondary-foreground", "hover:bg-secondary/80"],
    ["AC3 destructive rest", button, "text-white", "dark:bg-destructive/60"],
    ["AC3 badge link hover", badge, "[a&]:hover:text-accent-foreground", "[a&]:hover:bg-accent"],
    ["AC9 update banner dismiss", banner, "hover:text-foreground", "hover:bg-accent"],
  ]
  for (const [name, src, text, fill] of rows) {
    it(`${name}: ${text} on ${fill} ≥ 4.5:1 over every surface`, () => {
      expect(src).toContain(text)
      expect(src).toContain(fill)
      for (const base of BASES) {
        const bg = over(utility(fill), resolve(`var(${base})`))
        expect(ratio(over(utility(text), bg), bg), `over ${base}`).toBeGreaterThanOrEqual(4.5)
      }
    })
  }

  // The design review saw outline (input/30 → input/50) and ghost (a 3.5% tint) hovers as no change at all.
  it("AC1/AC2 outline and ghost hover is a visible step from rest over every container, with readable text", () => {
    expect(button).toContain("hover:text-accent-foreground")
    expect(button).toContain("dark:bg-input/30")
    const hover = resolve(prop(decls(':where([data-slot="button"]:is([data-variant="outline"], [data-variant="ghost"]):hover)'), "background-color"))
    const rests: [string, RGBA][] = [["outline", utility("dark:bg-input/30")], ["ghost", [0, 0, 0, 0]]]
    const text = resolve("var(--color-accent-foreground)").slice(0, 3)
    for (const base of BASES) {
      const b = resolve(`var(${base})`)
      const lit = over(hover, b)
      for (const [variant, rest] of rests) expect(ratio(over(rest, b), lit), `${variant} over ${base}`).toBeGreaterThanOrEqual(1.2)
      expect(ratio(text, lit), `text over ${base}`).toBeGreaterThanOrEqual(4.5)
    }
  })

  it("AC3 destructive hover: the unlayered rule wins over hover:bg-destructive/90 with readable white text", () => {
    expect(button).toContain("hover:bg-destructive/90")
    const fill = resolve(prop(decls(':is(button, a)[data-variant="destructive"]:hover'), "background-color"))
    for (const base of BASES) expect(ratio([255, 255, 255], over(fill, resolve(`var(${base})`))), `over ${base}`).toBeGreaterThanOrEqual(4.5)
  })

  it("AC4 chat card: Keep / Allow / Approve keeps a light fill and dark text on hover", () => {
    const text = resolve(prop(decls(".save-card-actions .save-card-keep"), "color"))
    const fill = resolve(prop(decls(".save-card-actions .save-card-keep:hover"), "background"))
    expect(lum(fill.slice(0, 3))).toBeGreaterThan(0.5)
    expect(ratio(text.slice(0, 3), over(fill, resolve("var(--surface)")))).toBeGreaterThanOrEqual(4.5)
  })

  describe("AC5 menus: the highlighted item over glass", () => {
    const glass = over(resolve("var(--glass-strong)"), resolve("var(--bg)"))
    const highlight = over(resolve("var(--accent-soft)"), glass)
    it("item text and the AI picker's sub-line", () => {
      expect(ratio(resolve("var(--text)").slice(0, 3), highlight)).toBeGreaterThanOrEqual(4.5)
      expect(ratio(resolve(prop(decls(".agent-picker-sub"), "color")).slice(0, 3), highlight)).toBeGreaterThanOrEqual(4.5)
    })
    it("the chat row menu's Delete item (PR #39, data-destructive) when highlighted", () => {
      const rule = decls(".glass-menu-item[data-destructive][data-highlighted]")
      const bg = over(resolve(prop(rule, "background")), glass)
      expect(ratio(resolve(prop(rule, "color")).slice(0, 3), bg)).toBeGreaterThanOrEqual(4.5)
    })
  })

  it("AC2 ghost buttons with a consumer text colour take the readable hover text", () => {
    // Red on any visible hover fill over a card is under 4.5:1; a consumer hover:text-* also displaces the primitive's.
    const red = over(resolve("var(--color-destructive)"), [0, 0, 0])
    expect(ratio(red, over(utility("dark:hover:bg-accent/50"), resolve("var(--surface)")))).toBeLessThan(4.5)
    expect(read("components/agent-avatar-form.tsx")).not.toContain("hover:text-destructive")
    // edit-department-dialog's resting text-destructive is a base class, so the primitive's hover text still applies.
    expect(read("components/os/departments/edit-department-dialog.tsx")).toMatch(/variant="ghost" className="text-destructive"/)
    // The Terminal row's ⌘J follows its button's colour into the hover state instead of staying muted.
    const kbd = read("components/workspace.tsx").match(/<kbd\s[^>]*className="([^"]*)"[^>]*>\s*⌘J/)?.[1].split(/\s+/) ?? []
    expect(kbd).toContain("text-current")
    expect(kbd).not.toContain("text-muted-foreground")
  })

  it("AC7 a checked Switch's thumb contrasts with its track ≥ 3:1", () => {
    expect(read("components/ui/switch.tsx")).toContain("data-[state=checked]:bg-primary")
    const thumb = resolve(prop(decls('[data-slot="switch-thumb"][data-state="checked"]'), "background-color"))
    expect(ratio(thumb.slice(0, 3), resolve("var(--color-primary)").slice(0, 3))).toBeGreaterThanOrEqual(3)
  })
})

/** Every non-test .tsx under a folder. */
function tsxFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name)
    return e.isDirectory() ? tsxFiles(p) : p.endsWith(".tsx") && !p.endsWith(".test.tsx") ? [p] : []
  })
}

// Strings in .tsx that only look like a colour class. A real class never goes here: map its token instead.
const NOT_CLASSES = new Set<string>([])

describe("no dead colour tokens (AC10)", () => {
  it("every colour utility in app/ and components/ generates CSS", async () => {
    const { compile } = await import("tailwindcss")
    const cwd = process.cwd()
    const sheets: Record<string, string> = { tailwindcss: "node_modules/tailwindcss/index.css", "tw-animate-css": "node_modules/tw-animate-css/dist/tw-animate.css" }
    const { build } = await compile(css, {
      base: path.join(cwd, "app"),
      loadStylesheet: async (id) => {
        const p = path.join(cwd, sheets[id])
        return { path: p, base: path.dirname(p), content: fs.readFileSync(p, "utf-8") }
      },
    })
    const COLOUR = /^-?(bg|text|border(-[xytrblse])?|ring(-offset)?|fill|stroke|outline|divide|placeholder|caret|decoration|accent)-[a-z]/
    const candidates = new Set<string>()
    for (const f of [...tsxFiles(path.join(cwd, "app")), ...tsxFiles(path.join(cwd, "components"))])
      // Only quoted strings (className, cn(), cva): JSX prose is unquoted, so a word in copy is never a candidate.
      for (const tok of (fs.readFileSync(f, "utf-8").match(/"[^"\n]*"|`[^`]*`/g) ?? []).join(" ").split(/[\s"'`{}()<>,]+/))
        if (COLOUR.test(tok.split(":").pop()!) && !NOT_CLASSES.has(tok)) candidates.add(tok)
    // build() is incremental: a candidate that adds nothing to the output generated nothing.
    let size = build([]).length
    const dead: string[] = []
    for (const c of candidates) {
      const next = build([c]).length
      if (next === size) dead.push(c)
      size = next
    }
    expect(dead).toEqual([])
  }, 30_000)
})
