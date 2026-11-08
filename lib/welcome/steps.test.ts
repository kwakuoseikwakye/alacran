import { describe, it, expect, vi } from "vitest"
import os from "node:os"
import {
  NAME_TAKEN_TEXT,
  NAME_UNUSABLE_TEXT,
  companyRootFor,
  createWelcomeCompany,
  firstRunRedirect,
  openingLineFor,
  packForChip,
  resolveWelcome,
  sourcesLine,
  startChatting,
} from "./steps"
import { DEFAULT_COMPANY_STARTER_PACK_ID } from "@/lib/company-starter-packs"

const acme = { id: "acme", name: "Acme", kind: "command-set", rootPath: "/fake/acme" }
const builtin = { id: "plh-ops", name: "PLH Ops", kind: "command-set", rootPath: "/fake/plh" }
const outside = { id: "proj", name: "Proj", kind: "external", rootPath: "/fake/proj" }

describe("who gets the first run (Review Focus 3)", () => {
  it("only a machine with no company at all goes to /welcome", () => {
    expect(firstRunRedirect([])).toBe("/welcome")
    expect(firstRunRedirect([builtin])).toBeNull()
    expect(firstRunRedirect([acme, outside])).toBeNull()
  })

  it("an existing user (any agent, a built-in included) is sent home from screens 1 and 2", () => {
    for (const agents of [[builtin], [acme], [outside]]) {
      expect(resolveWelcome({}, agents)).toEqual({ redirect: "/" })
      expect(resolveWelcome({ step: "1" }, agents)).toEqual({ redirect: "/" })
      expect(resolveWelcome({ step: "2" }, agents)).toEqual({ redirect: "/" })
    }
  })
})

describe("step routing", () => {
  it("a fresh install gets screen 1 by default and for anything it doesn't recognise", () => {
    for (const step of [undefined, "1", "0", "4", "abc", "3"]) expect(resolveWelcome({ step }, [])).toEqual({ step: 1 })
    expect(resolveWelcome({ step: ["2", "2"] }, [])).toEqual({ step: 1 })
    expect(resolveWelcome({ step: "2" }, [])).toEqual({ step: 2 })
  })

  it("screen 3 needs a registered command-set company", () => {
    expect(resolveWelcome({ step: "3", company: "acme" }, [acme])).toEqual({ step: 3, company: acme })
    expect(resolveWelcome({ step: "3", company: "ghost" }, [acme])).toEqual({ redirect: "/" })
    expect(resolveWelcome({ step: "3" }, [acme])).toEqual({ redirect: "/" })
    expect(resolveWelcome({ step: "3", company: ["acme"] }, [acme])).toEqual({ redirect: "/" })
    expect(resolveWelcome({ step: "3", company: "proj" }, [outside])).toEqual({ redirect: "/" })
  })
})

describe("screen 2: create", () => {
  it("chips map to packs: Software to the engineering pack, everything else to the default", () => {
    expect(packForChip("Software")).toBe("software-engineering")
    for (const chip of ["Solo / freelance", "Shop", "Agency", "Other", null] as const) expect(packForChip(chip)).toBe(DEFAULT_COMPANY_STARTER_PACK_ID)
  })

  it("creates in <home>/.alacran/companies/<slug> with the chip's pack", async () => {
    const create = vi.fn(async () => ({ ok: true as const, company: { id: "kwakye-studio" } }))
    const home = "/fake/home"
    await expect(createWelcomeCompany({ name: "  Kwakye Studio! ", chip: "Software", homeDir: home }, create)).resolves.toEqual({ ok: true, companyId: "kwakye-studio" })
    expect(create).toHaveBeenCalledWith("Kwakye Studio!", "/fake/home/.alacran/companies/kwakye-studio", "software-engineering")
    expect(companyRootFor(os.homedir(), "x")).toContain("/.alacran/companies/x")
  })

  it("a taken name, an empty name and a throw all come back as plain sentences", async () => {
    const taken = vi.fn(async () => ({ ok: false as const, message: "This path already exists" }))
    await expect(createWelcomeCompany({ name: "Acme", chip: null, homeDir: "/h" }, taken)).resolves.toEqual({ ok: false, message: NAME_TAKEN_TEXT })
    const never = vi.fn()
    await expect(createWelcomeCompany({ name: "  !!! ", chip: null, homeDir: "/h" }, never)).resolves.toEqual({ ok: false, message: NAME_UNUSABLE_TEXT })
    expect(never).not.toHaveBeenCalled()
    const boom = vi.fn(async () => {
      throw new Error("EACCES /secret/path")
    })
    const res = await createWelcomeCompany({ name: "Acme", chip: null, homeDir: "/h" }, boom)
    expect(res.ok).toBe(false)
    expect(JSON.stringify(res)).not.toContain("/secret/path")
  })
})

describe("screen 3: start chatting", () => {
  const deps = () => ({ updateBot: vi.fn(async () => ({ ok: true })), dismissFirstRunGuide: vi.fn(async () => ({ ok: true })) })

  it("an unchanged name is not rewritten; the guide is dismissed; the chat opens", async () => {
    const d = deps()
    await expect(startChatting({ companyId: "acme", initialName: "Assistant", name: " Assistant " }, d)).resolves.toEqual({ ok: true, href: "/c/acme/bots/assistant/new" })
    expect(d.updateBot).not.toHaveBeenCalled()
    expect(d.dismissFirstRunGuide).toHaveBeenCalledWith("acme")
  })

  it("a changed name is saved on the Assistant, name only", async () => {
    const d = deps()
    await startChatting({ companyId: "acme", initialName: "Assistant", name: "Ama" }, d)
    expect(d.updateBot).toHaveBeenCalledWith("acme", "assistant", { name: "Ama" })
    expect(d.dismissFirstRunGuide).toHaveBeenCalledWith("acme")
  })

  it("a failed rename stops before the chat and says why; nothing is dismissed", async () => {
    const d = deps()
    d.updateBot.mockResolvedValueOnce({ ok: false, message: "Keep the name to 40 characters or fewer." } as never)
    await expect(startChatting({ companyId: "acme", initialName: "Assistant", name: "x".repeat(50) }, d)).resolves.toEqual({ ok: false, message: "Keep the name to 40 characters or fewer." })
    expect(d.dismissFirstRunGuide).not.toHaveBeenCalled()
  })

  it("a failed dismissal still opens the chat", async () => {
    const d = deps()
    d.dismissFirstRunGuide.mockRejectedValueOnce(new Error("disk"))
    await expect(startChatting({ companyId: "acme", initialName: "Assistant", name: "Assistant" }, d)).resolves.toMatchObject({ ok: true })
  })
})

describe("screen 4: the opening line (Ruling 8)", () => {
  const base = { isFirstBot: true, commandSet: true, empty: true, profileAnswered: false, companyName: "Kwakye Studio" }
  it("only on the first bot's empty chat of an undescribed command-set company", () => {
    expect(openingLineFor(base)).toBe("Hi! I don't know anything about Kwakye Studio yet. What do you sell, and who to?")
    expect(openingLineFor({ ...base, isFirstBot: false })).toBeUndefined()
    expect(openingLineFor({ ...base, empty: false })).toBeUndefined()
    expect(openingLineFor({ ...base, profileAnswered: true })).toBeUndefined()
    expect(openingLineFor({ ...base, commandSet: false })).toBeUndefined()
  })
})

describe("screen 1: what the scan found", () => {
  it("names each source, omits empty ones, never shows zero", () => {
    expect(
      sourcesLine([
        { label: "Claude Code", skills: 34, tools: 0 },
        { label: "Codex", skills: 0, tools: 0 },
        { label: "Claude Desktop", skills: 0, tools: 2 },
        { label: "Cursor", skills: 1, tools: 1 },
      ])
    ).toBe("34 skills from Claude Code · 2 tools from Claude Desktop · 1 skill and 1 tool from Cursor")
    expect(sourcesLine([])).toBe("")
  })
})
