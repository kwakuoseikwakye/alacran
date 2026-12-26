import React from "react"
import { readFileSync } from "node:fs"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"

vi.mock("@/lib/voice/voice-actions", () => ({
  saveAssistantPersona: vi.fn(),
  saveReadAloud: vi.fn(),
  saveSpeaker: vi.fn(),
  saveSystemVoice: vi.fn(),
  removeElevenLabsKey: vi.fn(),
}))
vi.mock("@/lib/updates/update-actions", () => ({ checkForUpdatesNow: vi.fn(), performUpdate: vi.fn(), restartApp: vi.fn() }))
const { recheckConnectStatus, getBackupStates, getCompanyRemote, removeLibrarySkill, removeCompany } = vi.hoisted(() => ({
  recheckConnectStatus: vi.fn(),
  getBackupStates: vi.fn(),
  getCompanyRemote: vi.fn(),
  removeLibrarySkill: vi.fn(),
  removeCompany: vi.fn(),
}))
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }))
vi.mock("@/lib/connect/connect-actions", () => ({ recheckConnectStatus }))
vi.mock("@/lib/github/github-actions", () => ({ getBackupStates, getCompanyRemote, backupCompany: vi.fn() }))
vi.mock("@/lib/import/actions", () => ({ removeLibrarySkill, importSkills: vi.fn(), importMcp: vi.fn(), scanThisMacAction: vi.fn() }))
vi.mock("@/lib/remove-company", () => ({ removeCompany }))
vi.mock("@/lib/scripting/access-actions", () => ({ setScriptAccess: vi.fn() }))

import { SettingsPanel } from "./settings-panel"
import { DictationRow, DICTATION_TEXT, DICTATION_ELSEWHERE, DICTATION_UPDATE } from "./os/settings/dictation-row"
import { ScriptsRow } from "./os/settings/scripts-row"
import type { VoiceSettingsView } from "@/lib/voice/settings-impl"
import type { PreferencesCompany } from "./settings-sections"
import type { ToolStatus } from "@/lib/connect/connect-status-impl"
import type { LibrarySkill } from "@/lib/skills/library"

// Components here rely on the automatic JSX runtime; this test file compiles classic.
;(globalThis as { React?: typeof React }).React = React

const AI_STATUSES: ToolStatus[] = [
  { id: "claude-code", label: "Claude Code", connected: true, detail: "", guidance: { steps: [] } },
  { id: "codex", label: "Codex", connected: false, needsSignIn: true, detail: "", guidance: { steps: [] } },
  { id: "kimi", label: "Kimi Code", connected: true, detail: "", guidance: { steps: [] } },
  { id: "google-antigravity", label: "Antigravity", connected: false, detail: "", guidance: { steps: [] } },
]
const LIBRARY: LibrarySkill[] = [{ name: "writer", description: "Writes things", source: "Claude", importedAt: "" }]
const COMPANIES: PreferencesCompany[] = [
  { id: "acme", name: "Acme Ltd", folder: "~/.alacran/companies/acme", kind: "command-set", removable: true, canBackup: true },
  { id: "side", name: "Side Project", folder: "~/code/side", kind: "external", removable: true, canBackup: false },
  { id: "ai-company-starter-main", name: "Starter", folder: "~/AI-Native/starter", kind: "command-set", removable: false, canBackup: true },
]

const VOICE: VoiceSettingsView = { readAloud: false, speaker: "system", hasElevenLabsKey: false, elevenlabsVoiceId: null, persona: null }

function html(voice: VoiceSettingsView = VOICE) {
  return renderToStaticMarkup(
    <SettingsPanel currentVersion="1.0.0" canAutoUpdate={false} voice={voice}
      aiStatuses={AI_STATUSES} librarySkills={LIBRARY} dataDir="/Users/ama/.alacran" dataDirShown="~/.alacran"
      companyList={COMPANIES} />
  )
}
const section = (h: string, id: string) => {
  const start = h.indexOf(`<section id="${id}"`)
  return h.slice(start, h.indexOf("</section>", start))
}

describe("Preferences page", () => {
  it("groups the side menu as You, AI, Your data, then App", () => {
    const h = html()
    const nav = h.slice(h.indexOf("<nav"), h.indexOf("</nav>"))
    const at = ["You", "AI", "Your data", "App"].map((g) => nav.indexOf(`>${g}<`))
    expect(at.every((i) => i > 0)).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
  })
  it("renders the sections in order under plain ids", () => {
    const h = html()
    const ids = ["profile", "ai", "skills", "tools", "companies", "backup", "updates", "about", "advanced"].map((id) => h.indexOf(`<section id="${id}"`))
    expect(ids.every((i) => i > 0)).toBe(true)
    expect([...ids].sort((a, b) => a - b)).toEqual(ids)
  })
  it("has no Appearance section: the app is dark only", () => expect(html()).not.toContain('id="appearance"'))
  it("keeps the old #assistant and #local anchors alive, on the section's top edge above its heading", () => {
    const h = html()
    for (const [id, alias] of [["profile", "assistant"], ["advanced", "local"]]) {
      expect(section(h, id)).toMatch(new RegExp(`^<section id="${id}"[^>]*><span id="${alias}" class="pref-alias"[^>]*></span><h3`))
    }
  })
  it("scopes the 124px anchor margin to the narrow layout", () => {
    const css = readFileSync("app/globals.css", "utf8")
    const narrow = css.indexOf("@media (max-width: 850px)")
    const at = [...css.matchAll(/scroll-margin-top:124px/g)].map((m) => m.index ?? 0)
    expect(at.length).toBe(1)
    expect(at[0]).toBeGreaterThan(narrow)
  })
  it("lists every AI agent with its real state from the statuses it was given, and probes nothing", () => {
    const ai = section(html(), "ai")
    expect(ai).toContain("Claude Code")
    expect(ai).toMatch(/Claude Code<\/p><p[^>]*>Ready</)
    // Claude Code, Codex and Antigravity answer in chat (2026-12-14): the others say so beside their state.
    expect(ai).toMatch(/Codex<\/p><p[^>]*>Needs you to sign in</)
    expect(ai).toMatch(/Kimi Code<\/p><p[^>]*>Ready · Can(&#x27;|')t answer in chat in Alacrán yet</)
    // Simple mode (the default before the browser says otherwise): a missing, non-default agent is hidden.
    expect(ai).not.toContain("Antigravity")
    expect(ai).toContain("Check again")
    expect(recheckConnectStatus).not.toHaveBeenCalled()
  })
  it("lists the skills library with a way to bring more in and to remove one", () => {
    const skills = section(html(), "skills")
    expect(skills).toContain("writer")
    expect(skills).toContain("Writes things · Brought in from Claude")
    expect(skills).toContain("Remove from library")
    expect(skills).toContain("Bring in skills from this computer")
    expect(removeLibrarySkill).not.toHaveBeenCalled()
  })
  it("links Connected tools to its own page", () => {
    expect(section(html(), "tools")).toContain('href="/system/connectors"')
  })
  it("lists companies by name and folder, without AgentCards", () => {
    const c = section(html(), "companies")
    expect(c).toContain("~/.alacran")
    expect(c).toContain("Acme Ltd")
    expect(c).toContain("~/.alacran/companies/acme · Company")
    expect(c).toContain("~/code/side · Your own folder")
    expect(c).toContain('href="/c/acme/chat"')
    expect(c.match(/Remove from Alacrán/g)).toHaveLength(2)
    expect(c).not.toContain("bento-card")
    expect(readFileSync("components/settings-sections.tsx", "utf8")).not.toMatch(/agent-card/)
  })
  it("does not check backups while rendering", () => {
    const b = section(html(), "backup")
    expect(b).toContain("Check")
    expect(b).not.toContain("Side Project")
    expect(b).not.toContain("Backed up")
    expect(getBackupStates).not.toHaveBeenCalled()
    expect(getCompanyRemote).not.toHaveBeenCalled()
  })
  // Owner, 2026-12-13: the Voice section is gone; only dictation's row (and its mic reset) stays, under Help & about.
  it("has no Voice section; Help & about carries dictation and keeps the old #voice anchor", () => {
    const h = html()
    expect(h).not.toContain('href="#voice"')
    for (const gone of ["Read replies aloud", "ElevenLabs", "This Mac&#x27;s voice", "Preview"]) expect(h).not.toContain(gone)
    const about = section(h, "about")
    expect(about).toContain("Dictation")
    // The static render is outside the Mac shell: no mic bridge, no reset.
    expect(about).toContain(DICTATION_ELSEWHERE)
    expect(about).not.toContain("Reset microphone permission")
    expect(about).toContain('id="voice"')
  })
  it("has none of the removed assistant-era voice controls", () => {
    const h = html()
    for (const gone of ["double clap", "AI for the Assistant", "Send spoken tasks", "Who hears you", "Use the microphone", "Deepgram"]) {
      expect(h).not.toContain(gone)
    }
  })
  it("the names form no longer holds a voice picker", () => {
    const p = section(html(), "profile")
    expect(p).not.toContain("My voice")
    expect(p).not.toContain("Preview")
  })
  it("offers the microphone reset only when the shell's mic bridge is there", () => {
    const mic = { force: vi.fn() }
    const inShell = renderToStaticMarkup(<DictationRow mic={mic} here="dictation" />)
    expect(inShell).toContain(DICTATION_TEXT)
    expect(inShell).toContain("Reset microphone permission")
    expect(mic.force).not.toHaveBeenCalled()
    const elsewhere = renderToStaticMarkup(<DictationRow mic={null} here="none" />)
    expect(elsewhere).toContain(DICTATION_ELSEWHERE)
    expect(elsewhere).not.toContain("Reset microphone permission")
  })

  it("a Mac shell without dictation says to update, not that speech becomes text here (M7)", () => {
    const old = renderToStaticMarkup(<DictationRow mic={{ force: vi.fn() }} here="update" />)
    expect(old).toContain("Update the Alacrán app to dictate here.")
    expect(old).not.toContain(DICTATION_TEXT)
    expect(DICTATION_UPDATE).toContain("press Fn twice")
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

describe("Scripts can open chats", () => {
  const row = (on: boolean) => renderToStaticMarkup(<ScriptsRow initial={on} />)
  it("off: a switch and what it does, no command yet", () => {
    expect(row(false)).toContain("Scripts can open chats")
    expect(row(false)).toMatch(/role="switch"[^>]*aria-checked="false"/)
    expect(row(false)).not.toContain("alacran-chat help")
  })
  it("on: the command to start from, by its full path, since not every Terminal looks in that folder", () => {
    expect(row(true)).toMatch(/role="switch"[^>]*aria-checked="true"/)
    expect(row(true)).toContain("~/.local/bin/alacran-chat help")
  })
  it("sits in Preferences, Advanced", () => {
    const h = html()
    expect(h.indexOf("Scripts can open chats")).toBeGreaterThan(h.indexOf('<section id="advanced"'))
  })
})
