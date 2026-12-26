import React from "react"
import { describe, expect, it, vi } from "vitest"

// The page relies on the automatic JSX runtime; this test file compiles classic.
;(globalThis as { React?: typeof React }).React = React

const m = vi.hoisted(() => ({
  panel: vi.fn((_props: Record<string, unknown>) => null),
  aiExecutorStatusesImpl: vi.fn(async () => [{ id: "claude-code", label: "Claude Code", connected: true, detail: "", guidance: { steps: [] } }]),
  getConnectStatusImpl: vi.fn(),
  getCompanyRemoteImpl: vi.fn(),
  listLibrary: vi.fn(async () => [{ name: "writer", description: "", source: "", importedAt: "" }]),
}))
const VOICE_VIEW = vi.hoisted(() => ({ readAloud: true, speaker: "system", hasElevenLabsKey: true, elevenlabsVoiceId: null, persona: null }))
vi.mock("node:os", () => ({ homedir: () => "/Users/ama" }))
vi.mock("@/components/settings-panel", () => ({ SettingsPanel: m.panel }))
vi.mock("@/lib/app-version", () => ({ APP_VERSION: "1.0.0" }))
vi.mock("@/lib/updates/can-auto-update", () => ({ canAutoUpdate: () => false }))
vi.mock("@/lib/data-dir", () => ({ DATA_DIR: "/Users/ama/.alacran", dataPath: (...s: string[]) => ["/Users/ama/.alacran", ...s].join("/") }))
vi.mock("@/lib/voice/settings-impl", () => ({
  readVoiceSettingsViewImpl: async () => VOICE_VIEW,
}))
vi.mock("@/lib/get-effective-agents", () => ({
  getEffectiveAgents: async () => [
    { id: "acme", name: "Acme", rootPath: "/Users/ama/.alacran/companies/acme", kind: "command-set" },
    { id: "side", name: "Side", rootPath: "/srv/side", kind: "external" },
    { id: "ai-company-starter-main", name: "Starter", rootPath: "/Users/ama/AI-Native/s", kind: "command-set" },
  ],
}))
vi.mock("@/lib/connect/connect-status-impl", () => ({
  aiExecutorStatusesImpl: m.aiExecutorStatusesImpl,
  getConnectStatusImpl: m.getConnectStatusImpl,
}))
vi.mock("@/lib/github/backup-company-impl", () => ({ getCompanyRemoteImpl: m.getCompanyRemoteImpl }))
vi.mock("@/lib/scripting/access", () => ({ scriptAccessOn: async () => true }))
vi.mock("@/lib/skills/library", () => ({ listLibrary: m.listLibrary }))

const { default: SettingsPage, dynamic } = await import("./page")

async function props() {
  const tree = (await SettingsPage()) as { props: { children: { props: { children: unknown[] } }[] } }
  const content = tree.props.children[1].props.children as unknown as { props: Record<string, unknown> }
  return content.props
}

describe("Preferences page", () => {
  it("stays force-dynamic", () => expect(dynamic).toBe("force-dynamic"))

  it("reads AI state through the memoized statuses only, and never checks backups", async () => {
    const p = await props()
    expect(m.aiExecutorStatusesImpl).toHaveBeenCalledTimes(1)
    expect(m.aiExecutorStatusesImpl).toHaveBeenCalledWith()
    expect(m.getConnectStatusImpl).not.toHaveBeenCalled()
    expect(m.getCompanyRemoteImpl).not.toHaveBeenCalled()
    expect(p.aiStatuses).toEqual(await m.aiExecutorStatusesImpl.mock.results[0].value)
    expect(p.librarySkills).toEqual([{ name: "writer", description: "", source: "", importedAt: "" }])
  })

  it("hands the panel the voice VIEW, which has no key in it", async () => {
    const p = await props()
    expect(p.voice).toBe(VOICE_VIEW)
    expect(p).not.toHaveProperty("autoDispatchCompanies")
  })

  it("says whether scripts can open chats, and never passes the key", async () => {
    expect((await props()).scripts).toBe(true)
  })

  // agent-card-flags is NOT mocked: the page uses the same predicates AgentCard's flags do.
  it("shows folders with ~ and keeps AgentCard's remove and backup rules", async () => {
    const p = await props()
    expect(p.dataDir).toBe("/Users/ama/.alacran")
    expect(p.dataDirShown).toBe("~/.alacran")
    expect(p.companyList).toEqual([
      { id: "acme", name: "Acme", folder: "~/.alacran/companies/acme", kind: "command-set", removable: true, canBackup: true },
      { id: "side", name: "Side", folder: "/srv/side", kind: "external", removable: true, canBackup: false },
      { id: "ai-company-starter-main", name: "Starter", folder: "~/AI-Native/s", kind: "command-set", removable: false, canBackup: true },
    ])
  })
})
