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

  // v252: Home is the chat, and there is no separate Ask page to send anyone to.
  it("describes Home as the first bot's chat, each bot's own chats, and names no Ask page", () => {
    const block = buildAppMapBlock()
    expect(block).not.toContain("Ask Alacrán")
    expect(block).toMatch(/Home: opens the company's first bot's chat\./)
    expect(block).toContain("each bot has its own chats at /c/<id>/bots/<bot>")
    expect(buildAppMapBlock("/c/acme/bots/sales", "Acme")).toContain("on the Bots page of Acme")
    expect(block).toContain("nothing reaches the company file until they press Keep")
    expect(buildAppMapBlock("/c/acme/dashboard", "Acme")).toContain("on the Home page of Acme")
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
    expect(pageSlugFromPath("/c/acme")).toBe("dashboard")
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
