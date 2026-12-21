import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { companyFiles, expandMentions, mentionedPaths, parseSlash, slashItems } from "./mentions"

describe("parseSlash", () => {
  it("reads a /name at the very start, with what follows", () => {
    expect(parseSlash("/digest this week")).toEqual({ name: "digest", rest: "this week" })
    expect(parseSlash("  /retro\n\nhow did it go  ")).toEqual({ name: "retro", rest: "how did it go" })
    expect(parseSlash("/check-messages")).toEqual({ name: "check-messages", rest: "" })
  })
  it("is never a path or a slash inside a sentence", () => {
    expect(parseSlash("and/or")).toBeNull()
    expect(parseSlash("run /digest")).toBeNull()
    expect(parseSlash("/")).toBeNull()
    expect(parseSlash("/Users/me/file")).toBeNull()
  })
})

describe("mentionedPaths", () => {
  it("takes each @word once, not an email address, and drops trailing punctuation", () => {
    expect(mentionedPaths("look at @notes/a.md, and @notes/a.md (@docs/b.md). mail me at ama@example.com")).toEqual(["notes/a.md", "docs/b.md"])
    expect(mentionedPaths("@AGENTS.md?")).toEqual(["AGENTS.md"])
    expect(mentionedPaths("an @ alone")).toEqual([])
  })
})

describe("a company folder", () => {
  let root: string
  let outside: string
  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "mentions-"))
    outside = await mkdtemp(path.join(tmpdir(), "mentions-out-"))
    await mkdir(path.join(root, ".claude/commands"), { recursive: true })
    await mkdir(path.join(root, ".agents/skills/pricing"), { recursive: true })
    await mkdir(path.join(root, "notes/company/messages"), { recursive: true })
    await mkdir(path.join(root, ".git"), { recursive: true })
    await mkdir(path.join(root, "node_modules/x"), { recursive: true })
    await mkdir(path.join(root, "secrets"), { recursive: true })
    await writeFile(path.join(root, ".claude/commands/digest.md"), "---\nname: digest\ndescription: Summarise the week\n---\n\n# /digest\n\nWrite the digest.\n")
    await writeFile(path.join(root, ".claude/commands/greet.md"), "---\ndescription: Say hi\n---\nGreet $ARGUMENTS warmly.\n")
    await writeFile(path.join(root, ".agents/skills/pricing/SKILL.md"), "---\nname: pricing\ndescription: Price a product\n---\nPrice it in three tiers.\n")
    await writeFile(path.join(root, "AGENTS.md"), "x")
    await writeFile(path.join(root, "notes/plan.md"), "x")
    await writeFile(path.join(root, "notes/company/messages/today.md"), "x")
    await writeFile(path.join(root, ".env"), "KEY=1")
    await writeFile(path.join(root, "secrets/key.txt"), "x")
    await writeFile(path.join(root, ".git/HEAD"), "x")
    await writeFile(path.join(root, "node_modules/x/i.js"), "x")
    await writeFile(path.join(outside, "private.md"), "x")
    await symlink(outside, path.join(root, "out"))
  })
  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
    await rm(outside, { recursive: true, force: true })
  })

  it("offers its files, shallow first, never a key file, outside text, .git or node_modules", async () => {
    const files = await companyFiles(root)
    expect(files[0]).toBe("AGENTS.md")
    expect(files).toContain("notes/plan.md")
    expect(files).toContain(".claude/commands/digest.md")
    for (const no of [".env", "secrets/key.txt", "notes/company/messages/today.md", ".git/HEAD", "node_modules/x/i.js", "out/private.md"]) expect(files).not.toContain(no)
  })

  it("offers its commands by file name and its skills by folder name", async () => {
    expect(await slashItems(root)).toEqual(
      expect.arrayContaining([
        { name: "digest", kind: "command", description: "Summarise the week" },
        { name: "greet", kind: "command", description: "Say hi" },
        { name: "pricing", kind: "skill", description: "Price a product" },
      ])
    )
  })

  it("writes a /command out in full, with what was typed after it", async () => {
    const { message, slash } = await expandMentions("/digest just the sales side", root)
    expect(slash).toBe(true)
    expect(message).toContain("The person ran the /digest command (.claude/commands/digest.md)")
    expect(message).toContain("What they wrote after it: just the sales side")
    expect(message).toContain("Write the digest.")
    expect(message).not.toContain("description: Summarise the week")
  })

  it("puts what was typed where a command says $ARGUMENTS", async () => {
    const { message } = await expandMentions("/greet Ama", root)
    expect(message).toContain("Greet Ama warmly.")
    expect(message).not.toContain("What they wrote after it")
  })

  it("writes a /skill out with where its other files are", async () => {
    const { message } = await expandMentions("/pricing for the starter plan", root)
    expect(message).toContain("The person asked for the pricing skill (.agents/skills/pricing/SKILL.md; its other files are in that folder)")
    expect(message).toContain("Price it in three tiers.")
  })

  it("leaves an unknown /name as typed", async () => {
    expect(await expandMentions("/nothing here", root)).toEqual({ message: "/nothing here", slash: false })
  })

  it("names the @ files inside the company, and never one outside it, a key file or outside text", async () => {
    const { message, slash } = await expandMentions("compare @notes/plan.md with @AGENTS.md, @../x.md @out/private.md @.env @secrets/key.txt @notes/company/messages/today.md @missing.md", root)
    expect(slash).toBe(false)
    expect(message).toContain("Read them before you answer:\n- notes/plan.md\n- AGENTS.md")
    for (const no of ["- ../x.md", "- out/private.md", "- .env", "- secrets/key.txt", "- notes/company/messages/today.md", "- missing.md"]) expect(message).not.toContain(no)
  })

  it("leaves a message with neither exactly as typed", async () => {
    expect(await expandMentions("what's on this week?", root)).toEqual({ message: "what's on this week?", slash: false })
  })
})
