import { describe, it, expect } from "vitest"
import path from "node:path"
import { buildAppMapBlock, pageSlugFromPath } from "./app-map"
import { NAV_GROUPS } from "../os/nav"
import { readPulse, formatCompanyContext, type CompanyContext } from "./gather-all-companies"
import type { Agent } from "../adapters/types"

describe("buildAppMapBlock", () => {
  it("names every nav destination, so no page is claimed not to exist", () => {
    const block = buildAppMapBlock()
    for (const item of NAV_GROUPS.flatMap((g) => g.items)) expect(block).toContain(item.label)
  })

  it("explains that drafts need approval and the app never sends", () => {
    const block = buildAppMapBlock()
    expect(block).toContain("only an approval saves it")
    expect(block).toContain("never sends")
  })

  // AC17/AC18: the Approvals page is gone; what waits is in the chat, and Company profile is in the sidebar, above Connected tools.
  it("names no Approvals page and says where waiting things are", () => {
    const block = buildAppMapBlock()
    expect(block).not.toContain("Approvals")
    expect(block).toContain("A draft waits for your OK in the chat")
    expect(block).toContain("Waiting for your OK")
    expect(block).toContain("Company profile, opened from the company switcher")
  })

  // One assistant: its chat is the front door, and there is no separate Ask page or bot list to send anyone to.
  it("describes the assistant's chat, names no bots and no Ask page", () => {
    const block = buildAppMapBlock()
    expect(block).not.toContain("Ask Alacrán")
    expect(block).not.toMatch(/\bbots?\b/i)
    expect(block).toContain("the company's assistant, with its chats at /c/<id>/chat")
    expect(buildAppMapBlock("/c/acme/chat/x", "Acme")).toContain("on the Chat page of Acme")
    expect(block).toContain("nothing reaches the company file until they press Keep")
    // The chat acts behind cards and picks its own model; it no longer runs on the company's AI.
    expect(block).toContain("On Ask it shows every change and command on a card and waits for Allow")
    expect(block).toContain("on Full access (the default) it runs commands, reads or changes files and uses the person's own tools (a browser tool, for one) without asking")
    expect(block).not.toContain("runs on the company's AI")
    expect(buildAppMapBlock("/c/acme", "Acme")).toContain("on the Chat page of Acme")
  })

  it("knows how to run chats beside each other, in their own copies, and from a script", () => {
    const block = buildAppMapBlock()
    expect(block).toContain("separate files to work on")
    expect(block).toContain("Scripts can open chats")
    expect(block).toContain("~/.local/bin/alacran-chat help")
  })

  // Owner, 2026-12-25: the buttons moved out of the message box, and a chat can use what is connected.
  it("says where Files and Skills are, and which apps every chat can use", () => {
    const block = buildAppMapBlock()
    expect(block).toContain("Skills, at the top right, opens the company's skills beside the chat")
    expect(block).not.toContain("Files under the message box")
    expect(block).toContain("every chat can use Google, Outlook, GitHub and Beeper")
  })

  it("says which page the person asked from", () => {
    expect(buildAppMapBlock("/c/acme/records", "Acme")).toContain("on the Records page of Acme")
    expect(buildAppMapBlock()).not.toContain("Right now")
  })
})

describe("buildAppMapBlock removed pages", () => {
  it("names no page that no longer exists", () => {
    const block = buildAppMapBlock()
    for (const gone of ["Departments:", "Automations", "Analytics", "Diagnostics", "Money in & out", "Leads & customers", "Content & social", "Communications & inquiries", "(money, leads"]) {
      expect(block).not.toContain(gone)
    }
  })
})

describe("buildAppMapBlock preferences", () => {
  it("describes Preferences by its groups", () => {
    const line = buildAppMapBlock().split("\n").find((l) => l.includes("Preferences")) ?? ""
    const at = ["You:", "AI:", "Your data:", "App:"].map((g) => line.indexOf(g))
    expect(at.every((i) => i > 0)).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
    for (const s of ["AI agents", "skills library", "Connected tools", "where Alacrán keeps", "backup to GitHub", "advanced mode"]) {
      expect(line).toContain(s)
    }
  })
})

describe("pageSlugFromPath", () => {
  it("reads company and machine-wide routes", () => {
    expect(pageSlugFromPath("/c/acme/records")).toBe("records")
    expect(pageSlugFromPath("/c/acme")).toBe("chat")
    expect(pageSlugFromPath("/settings?x=1")).toBe("settings")
    expect(pageSlugFromPath(undefined)).toBeNull()
  })
})

describe("readPulse inquiries", () => {
  const card = (status: string) => `---\nid: "inq-1"\nfrom: "Ama"\nsubject: "Invoice"\nstatus: "${status}"\n---\n### Draft reply\nHi.`
  const agent = { id: "acme", rootPath: "/co" } as Agent
  const dir = path.join("/co", "notes/comms/inquiries")
  const files: Record<string, string> = {
    [path.join(dir, "a.md")]: card("pending"),
    [path.join(dir, "b.md")]: card("approved"),
    [path.join(dir, "c.md")]: card("replied"),
  }
  const readFile = async (p: string) => {
    if (p in files) return files[p]
    throw new Error("missing")
  }
  const readDir = async (p: string) => (p === dir ? ["a.md", "b.md", "c.md"] : [])

  it("counts cards not yet marked replied, and shows them in the prompt", async () => {
    const pulse = await readPulse(agent, [], readFile, readDir)
    expect(pulse?.inquiriesWaiting).toBe(2)
    const ctx: CompanyContext = { id: "acme", name: "Acme", kind: "command-set", source: "name-only", text: "", truncated: false, pulse }
    expect(formatCompanyContext([ctx])).toContain("Inquiries waiting on a reply: 2")
  })
})
