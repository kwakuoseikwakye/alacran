import React from "react"
import { readFileSync } from "node:fs"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"

vi.mock("@/lib/voice/voice-actions", () => ({ saveAssistantExecutor: vi.fn(), saveAutoDispatch: vi.fn() }))
vi.mock("@/lib/updates/update-actions", () => ({ checkForUpdatesNow: vi.fn(), performUpdate: vi.fn(), restartApp: vi.fn() }))

import { SettingsPanel } from "./settings-panel"

// Components here rely on the automatic JSX runtime; this test file compiles classic.
;(globalThis as { React?: typeof React }).React = React

function html() {
  return renderToStaticMarkup(
    <SettingsPanel currentVersion="1.0.0" canAutoUpdate={false} voiceProviderId="browser" voiceHasKey={false}
      elevenlabsAgentReady={false} elevenlabsVoiceId={null} persona={null} />
  )
}

describe("Preferences page", () => {
  it("groups the side menu as You then App, with no empty AI or Your data group", () => {
    const h = html()
    const nav = h.slice(h.indexOf("<nav"), h.indexOf("</nav>"))
    expect(nav.indexOf(">You<")).toBeLessThan(nav.indexOf(">App<"))
    expect(nav).not.toContain(">AI<")
    expect(nav).not.toContain(">Your data<")
  })
  it("renders the sections in order under plain ids", () => {
    const h = html()
    const ids = ["profile", "appearance", "voice", "updates", "about", "advanced"].map((id) => h.indexOf(`<section id="${id}"`))
    expect(ids.every((i) => i > 0)).toBe(true)
    expect([...ids].sort((a, b) => a - b)).toEqual(ids)
  })
  it("keeps the old #assistant and #local anchors alive", () => {
    const h = html()
    expect(h.indexOf('id="assistant"')).toBeGreaterThan(h.indexOf('<section id="profile"'))
    expect(h.indexOf('id="local"')).toBeGreaterThan(h.indexOf('<section id="advanced"'))
  })
  it("moves the assistant's AI and spoken-task settings under Voice", () => {
    const h = html()
    expect(h.indexOf("AI for the Assistant")).toBeGreaterThan(h.indexOf('<section id="voice"'))
    expect(h.indexOf("AI for the Assistant")).toBeLessThan(h.indexOf('<section id="updates"'))
  })
  it("describes advanced mode as on unless turned off", () => {
    const h = html()
    expect(h).toContain("It is on unless you turn it off")
    expect(h).not.toContain("New installs start with it off")
    expect(h).not.toContain("Assistant page")
  })
  it("the advanced doc comment says the same", () => {
    expect(readFileSync("components/advanced-only.tsx", "utf8")).not.toMatch(/Off by default/)
  })
})
