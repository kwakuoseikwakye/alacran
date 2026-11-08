import { mkdtemp, mkdir, writeFile, symlink, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { TEMPLATE_MANIFEST } from "@/lib/company-template-manifest"
import { listBots, readBot, implicitAssistant, isBotSlug, SOUL_MAX_CHARS } from "./bots"

let root: string
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "bots-"))
})
afterEach(() => rm(root, { recursive: true, force: true }))

async function bot(slug: string, yaml: string, soul = "hi") {
  const d = path.join(root, "bots", slug)
  await mkdir(d, { recursive: true })
  await writeFile(path.join(d, "bot.yaml"), yaml)
  await writeFile(path.join(d, "soul.md"), soul)
}

describe("bots", () => {
  it("no bots/ gives the implicit Assistant", async () => {
    expect(await listBots(root)).toEqual([implicitAssistant()])
  })
  it("lists assistant first, then by name", async () => {
    await bot("zed", "name: Zed")
    await bot("assistant", "name: Zzz Assistant")
    await bot("amy", "name: Amy")
    expect((await listBots(root)).map((b) => b.slug)).toEqual(["assistant", "amy", "zed"])
  })
  it("skips bad slugs, unparseable yaml and symlinks escaping bots/", async () => {
    await bot("Bad Slug", "name: x")
    await bot("broken", "name: [unclosed")
    const outside = await mkdtemp(path.join(tmpdir(), "outside-"))
    await writeFile(path.join(outside, "bot.yaml"), "name: Evil")
    await symlink(outside, path.join(root, "bots", "evil"))
    await bot("ok", "name: Ok")
    expect((await listBots(root)).map((b) => b.slug)).toEqual(["ok"])
    expect(await readBot(root, "../x")).toBeNull()
    expect(isBotSlug("claude-code")).toBe(true)
    expect(isBotSlug("../x")).toBe(false)
    await rm(outside, { recursive: true, force: true })
  })
  it("caps the soul, nulls unknown agents, defaults unknown colours", async () => {
    await bot("big", "name: Big\nagent: nonsense\ncolor: pink", "x".repeat(50_000))
    const b = (await readBot(root, "big"))!
    expect(b.soul).toHaveLength(SOUL_MAX_CHARS)
    expect(b.agent).toBeNull()
    expect(b.color).toBe(implicitAssistant().color)
  })
  it("the real bundled template ships a readable Assistant bot, and the manifest copies it", async () => {
    expect(TEMPLATE_MANIFEST).toContain("bots")
    const b = (await readBot(path.join(process.cwd(), "templates", "company-starter"), "assistant"))!
    expect(b).toMatchObject({ name: "Assistant", agent: null, implicit: false })
    expect(b.soul).toContain("main point of contact")
  })
})
