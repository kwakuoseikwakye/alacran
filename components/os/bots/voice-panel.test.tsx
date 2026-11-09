import { describe, it, expect, vi } from "vitest"
import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
globalThis.React = React

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }))
vi.mock("@/lib/bots/actions", () => ({ retryBotCommit: vi.fn(), setBotReadAloud: vi.fn(), setBotSkill: vi.fn(), updateBot: vi.fn() }))

import { VoicePanel, readAloudChoice } from "./bot-settings"

const html = (initial: boolean | undefined, preferencesOn: boolean) =>
  renderToStaticMarkup(<VoicePanel companyId="acme" slug="sales" initial={initial} preferencesOn={preferencesOn} />)

describe("VoicePanel", () => {
  it("offers three choices with the Preferences state in the first label", () => {
    const off = html(undefined, false)
    expect(off.match(/type="radio"/g)).toHaveLength(3)
    expect(off).toContain("Use my Preferences setting (currently off)")
    expect(html(undefined, true)).toContain("(currently on)")
    expect(off).toContain("Always read replies aloud")
    expect(off).toContain("Never read replies aloud")
  })
  it("starts on the saved choice", () => {
    expect(html(true, false).match(/checked=""[^>]*value="on"|value="on"[^>]*checked=""/)).not.toBeNull()
    expect([undefined, true, false].map(readAloudChoice)).toEqual(["default", "on", "off"])
  })
})
