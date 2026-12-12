import { describe, it, expect, vi, beforeAll, afterAll } from "vitest"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import React, { type ReactElement } from "react"
// Classic JSX transform (this repo's vitest config has no React plugin) needs
// `React` in global scope — same fix components/add-company-form.test.tsx uses.
globalThis.React = React

/**
 * `CompanyLayout` is an async Server Component — calling it directly returns
 * a plain React element tree (an object graph), never renders. That's enough
 * to inspect the props it hands to `<Shell>` without touching
 * jsdom or React's renderer at all.
 */

vi.mock("@/lib/get-effective-agents", () => ({
  getEffectiveAgents: async () => [
    { id: "acme", name: "Acme", rootPath: "/companies/acme", kind: "command-set" },
    { id: "ext", name: "Outside", rootPath: "/companies/ext", kind: "external" },
  ],
}))

// Hermetic chat reads: no data folder.
const chatLimits: Array<number | undefined> = []
const archived = vi.hoisted(() => ({ has: false }))
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`
vi.mock("@/lib/chat/conversation", () => ({
  listChats: async (_company: string, _deps: unknown, limit?: number) => {
    chatLimits.push(limit)
    return Array.from({ length: 12 }, (_, i) => ({ chatId: uuid(i), title: `Chat ${i}`, updatedAt: "x" })).slice(0, limit ?? 50)
  },
  hasArchivedChats: async () => archived.has,
}))
vi.mock("@/lib/assistant/resolve-persona", () => ({ readPersonaForCompany: async () => ({ assistantName: "Ada" }) }))

// Hermetic badge inputs: one review for this company, one for another.
vi.mock("@/lib/company-commands/pending-reviews", () => ({
  listPendingReviews: async () => [
    { agentId: "acme", commandId: "digest" },
    { agentId: "other", commandId: "digest" },
  ],
}))

const countPendingProposals = vi.fn(async () => 0)
vi.mock("@/lib/memory-core/proposals", () => ({ countPendingProposals: () => countPendingProposals() }))
const listToolActions = vi.fn(async (): Promise<Array<{ status: string }>> => [])
vi.mock("@/lib/tools/actions-store", () => ({ listToolActions: () => listToolActions() }))

const { default: CompanyLayout } = await import("./layout")

function findShellProps(element: unknown): Record<string, unknown> | undefined {
  if (!element || typeof element !== "object") return undefined
  const el = element as ReactElement & { props?: Record<string, unknown> }
  if (typeof el.type === "function" && el.type.name === "Shell") return el.props
  const children = el.props?.children
  if (Array.isArray(children)) {
    for (const child of children) {
      const found = findShellProps(child)
      if (found) return found
    }
  } else if (children) {
    return findShellProps(children)
  }
  return undefined
}

describe("CompanyLayout", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "layout-jobs-"))
  const stateFile = path.join(tmp, "jobs", "acme", "state.json")
  const stateBody = JSON.stringify({ flags: [{ id: "f1", open: true }] })
  const prevDir = process.env.ALACRAN_DATA_DIR
  beforeAll(() => {
    process.env.ALACRAN_DATA_DIR = tmp
    fs.mkdirSync(path.dirname(stateFile), { recursive: true })
    fs.writeFileSync(stateFile, stateBody)
  })
  afterAll(() => {
    if (prevDir === undefined) delete process.env.ALACRAN_DATA_DIR
    else process.env.ALACRAN_DATA_DIR = prevDir
    fs.rmSync(tmp, { recursive: true, force: true })
  })

  it("ignores a leftover unattended-jobs state file: the badge does not count it and the file is untouched", async () => {
    const element = await CompanyLayout({ children: null, params: Promise.resolve({ companyId: "acme" }) })
    expect(findShellProps(element)?.pendingReviews).toBe(1)
    expect(fs.readFileSync(stateFile, "utf8")).toBe(stateBody)
  })

  it("counts this company's command reviews in the badge, and not another company's", async () => {
    const element = await CompanyLayout({
      children: null,
      params: Promise.resolve({ companyId: "acme" }),
    })

    // One acme review. The other company's review is not this badge's.
    expect(findShellProps(element)?.pendingReviews).toBe(1)
  })

  // One assistant: its eight newest chats, and whether there are more; no bot list, no "New bot".
  it("hands the shell the assistant with its eight newest chats, reading no more than nine titles", async () => {
    chatLimits.length = 0
    const props = findShellProps(await CompanyLayout({ children: null, params: Promise.resolve({ companyId: "acme" }) }))
    const assistant = props?.assistant as { name: string; chats: unknown[]; more: boolean }
    expect([assistant.name, assistant.chats.length, assistant.more]).toEqual(["Ada", 8, true])
    expect(chatLimits).toEqual([9])
    expect(props).not.toHaveProperty("bots")
    expect(props).not.toHaveProperty("canAddBot")
    const commands = props?.commands as Array<{ label: string; href: string }>
    expect(commands.find((c) => c.label === "New chat")?.href).toBe("/c/acme/chat/new")
    expect(commands.some((c) => /bot/i.test(c.label))).toBe(false)
  })

  it("tells the sidebar whether any chat is archived, so it offers Archived only then", async () => {
    const assistantOf = async () => findShellProps(await CompanyLayout({ children: null, params: Promise.resolve({ companyId: "acme" }) }))?.assistant as { hasArchived?: boolean }
    archived.has = true
    expect((await assistantOf()).hasArchived).toBe(true)
    archived.has = false
    expect((await assistantOf()).hasArchived).toBe(false)
  })

  it("counts facts the chat suggested saving in the badge (AC10)", async () => {
    countPendingProposals.mockResolvedValueOnce(1)
    const element = await CompanyLayout({ children: null, params: Promise.resolve({ companyId: "acme" }) })
    expect(findShellProps(element)?.pendingReviews).toBe(2)
  })

  it("counts the assistant's pending tool actions in the badge", async () => {
    listToolActions.mockResolvedValueOnce([{ status: "pending" }, { status: "done" }])
    const element = await CompanyLayout({ children: null, params: Promise.resolve({ companyId: "acme" }) })
    expect(findShellProps(element)?.pendingReviews).toBe(2)
  })
})
