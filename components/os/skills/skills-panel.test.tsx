import { describe, it, expect, vi } from "vitest"
import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
globalThis.React = React

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {} }) }))
vi.mock("next/link", () => ({
  default: ({ href, children, scroll: _scroll, ...rest }: { href: string; children: React.ReactNode; scroll?: boolean }) =>
    React.createElement("a", { href, ...rest }, children),
}))
const previewGithubSkill = vi.hoisted(() => vi.fn())
vi.mock("@/lib/assistant/actions", () => ({
  createSkill: vi.fn(),
  copySkill: vi.fn(),
  addPackSkill: vi.fn(),
  addLibrarySkill: vi.fn(),
  previewGithubSkill,
  installGithubSkill: vi.fn(),
}))
const mode = vi.hoisted(() => ({ advanced: false }))
vi.mock("@/components/advanced-only", () => ({ useAdvancedMode: () => mode.advanced }))
vi.mock("@/lib/file-ops", () => ({ createEntry: vi.fn(), moveEntry: vi.fn(), deleteEntry: vi.fn() }))
vi.mock("@/lib/save-skill-content", () => ({ saveSkillContent: vi.fn() }))
vi.mock("@/lib/get-activity-detail", () => ({ getActivityDetail: vi.fn(async () => ({ ok: true, content: "x" })) }))
vi.mock("@/lib/add-portable-skills", () => ({ addPortableSkills: vi.fn(), previewPortableSkills: vi.fn() }))
vi.mock("@/components/os/import/import-button", () => ({ ImportButton: () => React.createElement("button", null, "Bring in skills from this computer") }))

import { readFileSync } from "node:fs"
import nodePath from "node:path"
import { SkillsPanel } from "./skills-panel"
import { DONE } from "@/components/file-actions"
import { SkillFileView } from "./skill-file-view"
import { GithubPreviewList } from "./github-import"
import type { PanelSkill } from "@/lib/os/skills/types"

const ROOT = "/co"
const skill = (name: string, appManaged: boolean, department: string): PanelSkill => ({
  name,
  description: `What ${name} does.`,
  department,
  appManaged,
  dir: `${ROOT}/.agents/skills/${name}`,
  skillFile: `${ROOT}/.agents/skills/${name}/SKILL.md`,
  files: [
    { name: "references", path: `${ROOT}/.agents/skills/${name}/references`, kind: "folder", children: [{ name: `${name}-notes.md`, path: `${ROOT}/.agents/skills/${name}/references/${name}-notes.md`, kind: "file" }] },
    { name: "SKILL.md", path: `${ROOT}/.agents/skills/${name}/SKILL.md`, kind: "file" },
  ],
  truncated: false,
})

const render = (over: Partial<React.ComponentProps<typeof SkillsPanel>> = {}) =>
  renderToStaticMarkup(
    React.createElement(SkillsPanel, {
      companyId: "acme",
      companyRoot: ROOT,
      companyName: "Acme",
      skills: [skill("invoices", false, "General"), skill("copywriting", true, "Marketing")],
      packs: [{ pack: "hr-people", label: "HR & People", skills: [{ name: "hr-onboarding", description: "Onboards." }] }],
      library: [{ name: "invoices", description: "Lib copy." }],
      needsMove: false,
      closeHref: "/c/acme/chat/abc",
      canWrite: true,
      ...over,
    })
  )

/** The markup of one skill's <details>, by its name: up to the next skill's, or the end. */
const MARK = '<details class="skills-panel-skill"'
const section = (html: string, name: string) => {
  const at = html.indexOf(`<summary><span class="skills-panel-name">${name}</span>`)
  const next = html.indexOf(MARK, at)
  return html.slice(html.lastIndexOf(MARK, at), next === -1 ? undefined : next)
}

// AC21: each skill with its "when it gets used" line, and its real files and folders inside its disclosure.
describe("SkillsPanel", () => {
  it("lists each skill with its description and nested files, and a Close link back to the chat", () => {
    const html = render()
    expect(html).toContain("invoices")
    expect(html).toContain("What invoices does.")
    expect(html).toContain("What copywriting does.")
    const own = section(html, "invoices")
    expect(own).toContain("references")
    expect(own).toContain("invoices-notes.md")
    expect(own).toContain("SKILL.md")
    expect(html).toMatch(/<a href="\/c\/acme\/chat\/abc"[^>]*>.*Close<\/a>/)
  })

  // AC26: an app-shipped skill has no write controls, only Make my own copy; an owned one has them.
  it("gives an owned skill file controls and an app-shipped one only Make my own copy", () => {
    const html = render()
    const shipped = section(html, "copywriting")
    for (const word of ["New file", "New folder", "Rename or move", "Delete", "Remove skill", ">Edit<"]) expect(shipped).not.toContain(word)
    expect(shipped).toContain("Make my own copy")
    const own = section(html, "invoices")
    expect(own).toContain("New file")
    expect(own).toContain("Remove skill")
    expect(own).not.toContain("Make my own copy")
  })

  // AC24: grouping is a select per skill, in the department order, on screen only.
  it("groups by department and offers a group select per skill", () => {
    const html = render()
    expect(html.indexOf(">General</h3>")).toBeLessThan(html.indexOf(">Marketing</h3>"))
    expect(html).toContain('aria-label="Group for invoices"')
  })

  // AC25/AC28: New skill (one short sentence) and Add a skill from packs and the library, never over one you have.
  it("offers New skill and Add a skill, and disables a name the company already has", () => {
    const html = render()
    expect(html).toContain("New skill")
    expect(html).toMatch(/maxLength="160"/i)
    expect(html).toContain("From Alacrán&#x27;s HR &amp; People pack")
    expect(html).toContain("hr-onboarding")
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Already added<\/button>/)
    expect(html).toContain("Bring in skills from this computer")
  })

  it("is read-only for a folder Alacrán only opens", () => {
    const html = render({ canWrite: false })
    for (const word of ["New skill", "Add a skill", "New file", "Make my own copy"]) expect(html).not.toContain(word)
    expect(html).toContain("invoices")
  })

  it("offers the move for a company whose commands haven't moved yet, and only when its list is empty", () => {
    expect(render({ skills: [], needsMove: true })).toContain("Let any AI run these commands")
    expect(render({ skills: [], needsMove: false })).not.toContain("Let any AI run these commands")
    expect(render({ skills: [], needsMove: false })).toContain("No skills yet.")
  })
})

// AC29: GitHub import only in Advanced, every file listed before Install, nothing fetched unless asked.
describe("From GitHub", () => {
  it("is absent in simple mode", () => {
    mode.advanced = false
    expect(render()).not.toContain("From GitHub")
  })

  it("in Advanced, offers an address and Show files, with no Install and no fetch from rendering", () => {
    mode.advanced = true
    try {
      const html = render()
      expect(html).toContain("From GitHub")
      expect(html).toMatch(/<input[^>]*type="url"/)
      expect(html).toContain("Show files")
      expect(html).not.toMatch(/>Install/)
      expect(previewGithubSkill).not.toHaveBeenCalled()
      // Its answers sit in its own status line, under the field inside the section, not at the panel's top.
      const section = html.slice(html.indexOf('aria-label="From GitHub"'))
      expect(section.indexOf('role="status"')).toBeGreaterThan(section.indexOf("Show files"))
      expect(section).toContain('title="Read this folder from GitHub and list every file. Nothing is installed yet."')
      // Part 3's Add buttons say what they do too.
      expect(html).toContain('title="Add a copy of this skill to this company."')
    } finally {
      mode.advanced = false
    }
  })

  it("lists every file with its badges before Install", () => {
    const html = renderToStaticMarkup(
      React.createElement(GithubPreviewList, {
        preview: {
          address: "https://github.com/acme/skills/tree/main/skills/pdf",
          commit: "0123456789abcdef0123456789abcdef01234567",
          name: "pdf",
          description: "Reads PDFs.",
          settings: ["allowed-tools", "hooks"],
          files: [
            { path: "SKILL.md", bytes: 40, executable: false, script: false, binary: false, text: "---\nname: pdf\n---\n" },
            { path: "scripts/run.sh", bytes: 8, executable: false, script: true, binary: false, text: "echo hi\n" },
            { path: "bin/tool", bytes: 6, executable: true, script: false, binary: true },
          ],
        },
        pending: false,
        onInstall: () => {},
        onCancel: () => {},
      })
    )
    const row = (p: string) => {
      const at = html.indexOf(`>${p}</span>`)
      return html.slice(at, html.indexOf("</li>", at))
    }
    expect(html).toContain("Installs as pdf")
    expect(html).toContain("github.com/acme/skills, commit 0123456")
    expect(html).toContain("2 files are code, can run, or aren&#x27;t text.")
    expect(html).toContain("Its SKILL.md also sets: allowed-tools, hooks.")
    expect(row("scripts/run.sh")).toContain(">Script<")
    expect(row("bin/tool")).toContain(">Can run<")
    expect(row("bin/tool")).toContain(">Not text<")
    expect(row("bin/tool")).not.toContain("<pre>")
    expect(row("SKILL.md")).toContain("<pre>")
    expect(row("SKILL.md")).not.toContain("skills-panel-badge")
    expect(html.indexOf(">Install pdf<")).toBeGreaterThan(html.indexOf(">bin/tool<"))
    expect(html).toContain('title="Add these files to this company&#x27;s skills."')
    expect(html).toContain('title="Close this list. Nothing is installed."')
    expect(html).toContain('title="Read this file&#x27;s text."')
    expect(html).toContain('<span class="sr-only"> scripts/run.sh</span>')
    expect(html).not.toContain("anyone&#x27;s copy")
  })

  it("says when the address names a commit by id, which GitHub serves from anyone's copy", () => {
    const at = (address: string) =>
      renderToStaticMarkup(
        React.createElement(GithubPreviewList, {
          preview: { address, commit: "03c203da".padEnd(40, "0"), name: "pdf", description: "", settings: [], files: [] },
          pending: false,
          onInstall: () => {},
          onCancel: () => {},
        })
      )
    expect(at("https://github.com/acme/skills/tree/03c203d/skills/pdf")).toContain("GitHub shows commits from anyone&#x27;s copy of a repository under its name")
    expect(at("https://github.com/acme/skills/tree/03c203d/skills/pdf")).toContain("may not be the work of the people who run github.com/acme/skills.")
    // GitHub resolves a 6-hex id (a fork's PR head on anthropics/skills answered 200); git's shortest is 4.
    for (const id of ["03c203", "03C203", "03c2", "03c203da8cded6c42fe38faa5312e1032c182f28"]) {
      expect(at(`https://github.com/acme/skills/tree/${id}/skills/pdf`)).toContain("anyone&#x27;s copy")
    }
    expect(at("https://github.com/acme/skills/tree/03c/skills/pdf")).not.toContain("anyone&#x27;s copy")
    expect(at("https://github.com/acme/skills/tree/main/skills/pdf")).not.toContain("anyone&#x27;s copy")
    expect(at("https://github.com/acme/skills")).not.toContain("anyone&#x27;s copy")
  })
})

// AC22/AC26: an opened file of an owned skill can be edited, renamed, moved and deleted; a shipped one can't.
describe("SkillFileView", () => {
  const view = (path: string, appManaged: boolean) =>
    renderToStaticMarkup(
      React.createElement(SkillFileView, {
        item: { path, name: path.slice(path.lastIndexOf("/") + 1), kind: "file", skillDir: `${ROOT}/.agents/skills/s`, appManaged },
        companyRoot: ROOT,
        canWrite: true,
        onBack: () => {},
        onDone: () => {},
      })
    )

  it("an owned file: Edit, Rename or move, Delete", () => {
    const html = view(`${ROOT}/.agents/skills/s/references/x.md`, false)
    for (const word of [">Edit<", "Rename or move", "Delete", "Back to skills"]) expect(html).toContain(word)
  })

  it("the top-level SKILL.md: removed with the skill, never moved or deleted alone", () => {
    const html = view(`${ROOT}/.agents/skills/s/SKILL.md`, false)
    expect(html).toContain("Remove skill")
    expect(html).not.toContain("Rename or move")
    expect(html).not.toContain(">Delete<")
  })

  it("an app-shipped file: read-only, no controls", () => {
    const html = view(`${ROOT}/.agents/skills/s/SKILL.md`, true)
    for (const word of [">Edit<", "Rename or move", "Delete", "New file", "Remove skill"]) expect(html).not.toContain(word)
    expect(html).toContain("read-only")
  })
})

// Round-1 review: each file action says what it did, so the panel never shows a stale "Skill made.".
describe("file action status lines", () => {
  it("names the action just done, one sentence each", () => {
    expect(DONE).toEqual({
      "create-file": "File added.",
      "create-folder": "Folder added.",
      move: "Moved.",
      delete: "Deleted.",
      "remove-skill": "Skill removed.",
    })
  })
})

// jsdom can't measure layout, so the rules that keep the chat's centred column are pinned as text.
// Closed, the chat must not grow (a growing flex item resolves .native-home's auto margins to 0 and runs
// edge to edge); open, it grows beside the panel with its own 24px gutters.
describe("chat column beside the skills panel", () => {
  const css = readFileSync(nodePath.join(process.cwd(), "app/globals.css"), "utf-8").replace(/\/\*[\s\S]*?\*\//g, "")
  const rule = (selector: string) => {
    const at = css.indexOf(`${selector} {`)
    expect(at, selector).toBeGreaterThan(-1)
    return css.slice(at, css.indexOf("}", at))
  }
  it("keeps part 2's centred 920px column with the panel closed", () => {
    expect(rule(".native-home")).toContain("width:min(920px, calc(100% - 48px)); margin:auto")
    expect(rule(".chat-split > main")).toMatch(/flex:\s*0 1 auto/)
    expect(css).not.toMatch(/\.chat-split > main \{[^}]*flex:\s*1/)
  })
  it("grows the chat with 24px gutters only when the panel is open", () => {
    const open = rule(".chat-split:has(> .skills-panel) > main")
    expect(open).toContain("flex-grow: 1")
    expect(open).toContain("margin-inline: 24px")
  })
  it("reserves the panel's scrollbar space, so the list and a file end at the same right edge", () => {
    expect(rule(".skills-panel")).toContain("scrollbar-gutter: stable")
  })
  it("keeps the GitHub result above the phone's bottom strip, and only on a phone", () => {
    const mobile = css.slice(css.indexOf("@media (max-width: 640px) {\n  .chat-split:has(> .skills-panel)"))
    expect(mobile.slice(0, mobile.indexOf("\n}"))).toContain(".skills-panel-import-status { scroll-margin-bottom: 96px; }")
    expect(css.match(/scroll-margin-bottom/g)).toHaveLength(1)
  })
})
