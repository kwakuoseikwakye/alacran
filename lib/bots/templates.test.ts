import { describe, it, expect, afterEach } from "vitest"
import { mkdtemp, mkdir, writeFile, readdir, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { listBotTemplates } from "./templates"
import { SOUL_MAX_CHARS, isBotSlug } from "./types"
import { isPaletteColor } from "@/lib/os/departments/palette"
import { createCompanyFromTemplateImpl } from "@/lib/create-company-from-template-impl"

const PACKS = path.join(process.cwd(), "templates", "packs")
const tmp: string[] = []
const mk = async () => {
  const d = await mkdtemp(path.join(tmpdir(), "bot-tpl-"))
  tmp.push(d)
  return d
}
const configDirBefore = process.env.CLAUDE_CONFIG_DIR
afterEach(async () => {
  if (configDirBefore === undefined) delete process.env.CLAUDE_CONFIG_DIR
  else process.env.CLAUDE_CONFIG_DIR = configDirBefore
  await Promise.all(tmp.splice(0).map((d) => rm(d, { recursive: true, force: true })))
})

describe("listBotTemplates against the real packs", () => {
  it("lists the six ready bots, valid, with unique ids", async () => {
    const list = await listBotTemplates()
    expect(list.map((t) => t.id).sort()).toEqual([
      "customer-support/support-desk",
      "hr-people/hiring-helper",
      "leadership-team/weekly-briefing",
      "marketing/campaign-planner",
      "sales/sales-follow-up",
      "software-engineering/code-reviewer",
    ])
    for (const t of list) {
      expect(isBotSlug(t.id.split("/")[1])).toBe(true)
      expect(isPaletteColor(t.color)).toBe(true)
      expect(t.soul.length).toBeLessThanOrEqual(SOUL_MAX_CHARS)
      expect(t.soul.startsWith("You are")).toBe(false)
      expect(t.purpose && t.tryLine && t.category && t.skills.length).toBeTruthy()
    }
  })

  it("never copies bots/ into a scaffolded company", async () => {
    const parent = await mk()
    process.env.CLAUDE_CONFIG_DIR = await mk()
    const target = path.join(parent, "co")
    const exec = async (_c: string, args: string[]) => {
      if (args.includes("init")) await mkdir(path.join(args[args.indexOf("-C") + 1], ".git"), { recursive: true })
      return { stdout: "", stderr: "" }
    }
    const r = await createCompanyFromTemplateImpl("Co", target, path.join(process.cwd(), "templates", "company-starter"), path.join(PACKS, "sales"), path.join(parent, "reg.json"), exec)
    expect(r.ok).toBe(true)
    // The base template's own bots/assistant is a company file; the pack's gallery roles are not.
    const bots = await readdir(path.join(target, "bots"))
    expect(bots).toContain("assistant")
    expect(bots).not.toContain("sales-follow-up")
  })
})

describe("listBotTemplates skip path", () => {
  it("skips broken templates and keeps the good one; never throws", async () => {
    const root = await mk()
    const bots = path.join(root, "sales", "bots")
    const put = async (role: string, yaml: string, soul = "Hello") => {
      await mkdir(path.join(bots, role), { recursive: true })
      await writeFile(path.join(bots, role, "bot.yaml"), yaml)
      await writeFile(path.join(bots, role, "soul.md"), soul)
    }
    await mkdir(path.join(root, "sales", ".claude", "commands"), { recursive: true })
    await writeFile(path.join(root, "sales", ".claude", "commands", "follow-up-lead.md"), "x")
    const ok = (extra = "") => `name: A\ncolor: "#0369a1"\nskills: [follow-up-lead]\n${extra}template:\n  id: x\n  purpose: p\n  try: t\n`
    await put("good", ok())
    await put("Bad_Slug", ok())
    await put("bad-yaml", "name: [")
    await put("bad-colour", ok().replace("#0369a1", "#123456"))
    await put("bad-skill", ok().replace("follow-up-lead", "nope"))
    await put("bad-soul", ok(), "x".repeat(SOUL_MAX_CHARS + 1))
    await mkdir(path.join(bots, "no-files"), { recursive: true })
    expect((await listBotTemplates(root)).map((t) => t.id)).toEqual(["sales/good"])
    expect(await listBotTemplates(path.join(root, "missing"))).toEqual([])
  })
})
