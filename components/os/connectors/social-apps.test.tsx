import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { connectComposioApp, refreshComposioAccounts } from "@/lib/composio/settings"
import { SOCIAL_APPS, type SocialApp } from "@/lib/composio/social"
import { TOOLKIT_SLUG } from "@/lib/composio/settings-impl"

globalThis.React = React
// No DOM: SocialApps runs as a function, with its state held here between renders.
const h = vi.hoisted(() => ({ states: [] as unknown[], i: 0, scripted: false }))
vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>()
  return {
    ...real,
    useState: (init: unknown) => {
      if (!h.scripted) return real.useState(init)
      const at = h.i++
      if (!(at in h.states)) h.states[at] = init
      return [h.states[at], (v: unknown) => void (h.states[at] = v)]
    },
  }
})
vi.mock("@/lib/composio/settings", () => ({ connectComposioApp: vi.fn(), refreshComposioAccounts: vi.fn() }))
import { SocialApps, SocialIntro } from "./social-apps"

const opened = vi.fn()
beforeEach(() => {
  h.states = []
  h.scripted = false
  vi.clearAllMocks()
  ;(globalThis as { window?: unknown }).window = { open: opened }
})

type Row = { props: { slug: string; action: { props: { onClick: () => Promise<void>; children: string } }; children: { props: { children: string } } | null; status: { props: { children: string } } } }
const html = (over: Partial<React.ComponentProps<typeof SocialApps>> = {}) => renderToStaticMarkup(<SocialApps apps={SOCIAL_APPS} enabled connected={[]} use={() => undefined} {...over} />)
function row(slug: string): Row["props"] {
  h.scripted = true
  h.i = 0
  const rows = SocialApps({ apps: SOCIAL_APPS, enabled: true, connected: [], use: () => undefined }) as unknown as Row[]
  h.scripted = false
  return rows.find((r) => r.props.slug === slug)!.props
}

describe("social media apps", () => {
  it("every app is a name Composio accepts", () => {
    for (const a of SOCIAL_APPS) expect(a.slug).toMatch(TOOLKIT_SLUG)
    expect(new Set(SOCIAL_APPS.map((a: SocialApp) => a.slug)).size).toBe(SOCIAL_APPS.length)
  })

  it("points at Composio's setup until it is on, then offers Connect, and Manage once connected", () => {
    expect(html({ enabled: false, connected: ["instagram"] })).not.toMatch(/<button|<a |Connected</)
    expect(renderToStaticMarkup(<SocialIntro enabled={false} />)).toContain(">Set up Composio<")
    expect(renderToStaticMarkup(<SocialIntro enabled />)).not.toContain("Set up Composio")
    const on = html({ connected: ["instagram"] })
    expect(on.match(/>Connect</g)).toHaveLength(SOCIAL_APPS.length - 1)
    expect(on.match(/>Manage</g)).toHaveLength(1)
  })

  it("opens the sign-in page, then asks Composio whether it worked", async () => {
    vi.mocked(connectComposioApp).mockResolvedValue({ ok: true, url: "https://c.example/x" })
    await row("instagram").action.props.onClick()
    expect(opened).toHaveBeenCalledWith("https://c.example/x", "_blank", "noopener,noreferrer")
    vi.mocked(refreshComposioAccounts).mockResolvedValueOnce({ ok: true, accounts: {} })
    expect(row("instagram").action.props.children).toBe("I've signed in")
    await row("instagram").action.props.onClick()
    expect(row("instagram").children?.props.children).toContain("doesn't show Instagram as connected yet")
    vi.mocked(refreshComposioAccounts).mockResolvedValueOnce({ ok: true, accounts: { instagram: [{ id: "ca_1", label: "" }] } })
    await row("instagram").action.props.onClick()
    expect(row("instagram").status.props.children).toBe("Connected")
  })

  it("X explains the developer app it needs when Composio can't sign in", async () => {
    vi.mocked(connectComposioApp).mockResolvedValue({ ok: false, message: "Composio couldn't do that right now (error 400)." })
    await row("twitter").action.props.onClick()
    expect(row("twitter").children?.props.children).toContain("needs your own developer app first")
    expect(opened).not.toHaveBeenCalled()
  })
})
