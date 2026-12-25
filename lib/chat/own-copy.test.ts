import { vi, afterEach, beforeEach, describe, expect, it } from "vitest"
import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { acquireLock, releaseLock } from "@/lib/file-lock"
import { _registerTeamForTests, TEAM_WORKING } from "@/lib/team/live"
import { appendTurn, chatFile, chatLockFile, ensureChatDir, type ChatRef } from "./conversation"
import { clearChatImpl, deleteChatImpl } from "./chat-files"
import { copyFolderFor, hasOwnCopy, readOwnCopy, UNKEPT } from "./own-copy"
import { discardOwnCopyImpl, keepOwnCopyImpl, ownCopyDiffImpl, ownCopyViewImpl, startOwnCopyImpl, type OwnCopyDeps } from "./own-copy-impl"

// Real git in a throwaway folder, as landing.test.ts does; the limit is raised for a full parallel suite.
vi.setConfig({ testTimeout: 20_000 })

const CHAT = "cccccccc-2222-4333-8444-555555555555"
const REF: ChatRef = { companyId: "acme", chatId: CHAT }

let dir: string
let repo: string
let dataDir: string
let refreshed: ChatRef[]
const git = (...args: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...args], { encoding: "utf-8" })
const deps = (over: Partial<OwnCopyDeps> = {}): OwnCopyDeps => ({
  dataDir,
  agents: async () => [{ id: "acme", name: "Acme", rootPath: repo }],
  refresh: async (ref) => void refreshed.push(ref),
  ...over,
})
const start = () => startOwnCopyImpl("acme", CHAT, deps())
const copyPath = async () => (await copyFolderFor(REF, { dataDir }))!
const seen = async () => {
  const view = await ownCopyViewImpl("acme", CHAT, deps())
  if (!view.ok) throw new Error(view.message)
  return view.files.map((f) => f.path)
}

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "own-copy-"))
  repo = path.join(dir, "company")
  dataDir = path.join(dir, "data", "chats")
  refreshed = []
  execFileSync("git", ["init", "-q", "-b", "master", repo])
  execFileSync("git", ["-C", repo, "config", "user.name", "t"])
  execFileSync("git", ["-C", repo, "config", "user.email", "t@t"])
  writeFileSync(path.join(repo, "notes.md"), "v1\n")
  writeFileSync(path.join(repo, ".gitignore"), "state/\n")
  git("add", "-A")
  git("commit", "-q", "-m", "init")
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe("a chat's own copy of the files", () => {
  it("is a separate folder outside the company, and the chat's agent starts afresh in it", async () => {
    expect(await hasOwnCopy(REF, { dataDir })).toBe(false)
    expect(await copyFolderFor(REF, { dataDir })).toBeNull()
    expect(await start()).toEqual({ ok: true, chatId: CHAT })
    const at = await copyPath()
    expect(at.startsWith(dataDir)).toBe(true)
    expect(readFileSync(path.join(at, "notes.md"), "utf-8")).toBe("v1\n")
    expect(await hasOwnCopy(REF, { dataDir })).toBe(true)
    expect(existsSync(chatFile(REF, { dataDir }))).toBe(true)
    expect(refreshed).toEqual([REF])
    expect(git("status", "--porcelain")).toBe("")
  })

  it("says when the company has unsaved changes the copy can't have", async () => {
    writeFileSync(path.join(repo, "notes.md"), "half written\n")
    const started = await start()
    expect(started.ok && started.note).toContain("aren't in this copy")
  })

  it("refuses a second copy, a folder with no history of its own, and a chat that is answering", async () => {
    expect((await start()).ok).toBe(true)
    expect(await start()).toMatchObject({ ok: false })
    const plain = path.join(dir, "plain")
    mkdirSync(plain)
    const other = "dddddddd-2222-4333-8444-555555555555"
    expect(await startOwnCopyImpl("acme", other, deps({ agents: async () => [{ id: "acme", name: "Acme", rootPath: plain }] }))).toMatchObject({ ok: false })
    await ensureChatDir({ companyId: "acme", chatId: other }, { dataDir })
    const lock = chatLockFile({ companyId: "acme", chatId: other }, { dataDir })
    await acquireLock(lock)
    expect(await startOwnCopyImpl("acme", other, deps())).toMatchObject({ ok: false, message: expect.stringContaining("still answering") })
    await releaseLock(lock)
    expect(await hasOwnCopy({ companyId: "acme", chatId: other }, { dataDir })).toBe(false)
  })

  it("lists what changed, a new file and the agent's own commits included, without writing anything", async () => {
    await start()
    const at = await copyPath()
    writeFileSync(path.join(at, "notes.md"), "v2\n")
    execFileSync("git", ["-C", at, "commit", "-qam", "agent commit"])
    writeFileSync(path.join(at, "plan reunión.md"), "new\n")
    mkdirSync(path.join(at, "state"))
    writeFileSync(path.join(at, "state", "big.csv"), "x\n")
    expect(await ownCopyViewImpl("acme", CHAT, deps())).toEqual({
      ok: true,
      files: [
        { status: "M", path: "notes.md" },
        { status: "A", path: "plan reunión.md" },
      ],
      ignored: ["state/"],
    })
    expect(execFileSync("git", ["-C", at, "status", "--porcelain"], { encoding: "utf-8" })).toContain("??")
    expect(readFileSync(path.join(repo, "notes.md"), "utf-8")).toBe("v1\n")
  })

  it("shows one changed file before and after, and nothing else", async () => {
    await start()
    const at = await copyPath()
    writeFileSync(path.join(at, "notes.md"), "v2\n")
    writeFileSync(path.join(dir, "secret.txt"), "private\n")
    symlinkSync(path.join(dir, "secret.txt"), path.join(at, "link.md"))
    expect(await ownCopyDiffImpl("acme", CHAT, "notes.md", deps())).toEqual({ before: "v1\n", after: "v2\n" })
    expect(await ownCopyDiffImpl("acme", CHAT, ".gitignore", deps())).toBeNull()
    expect(await ownCopyDiffImpl("acme", CHAT, "../company/notes.md", deps())).toBeNull()
    expect(JSON.stringify(await ownCopyDiffImpl("acme", CHAT, "link.md", deps()))).not.toContain("private")
  })

  it("Keep puts the changes in the company and ends the copy", async () => {
    await start()
    const at = await copyPath()
    writeFileSync(path.join(at, "notes.md"), "v2\n")
    writeFileSync(path.join(at, "new.md"), "added\n")
    expect(await keepOwnCopyImpl("acme", CHAT, await seen(), deps())).toMatchObject({ ok: true, message: expect.stringContaining("2 files") })
    expect(readFileSync(path.join(repo, "notes.md"), "utf-8")).toBe("v2\n")
    expect(readFileSync(path.join(repo, "new.md"), "utf-8")).toBe("added\n")
    expect(git("log", "-1", "--format=%s").trim()).toMatch(/^Keep chat: /)
    expect(existsSync(at)).toBe(false)
    expect(await hasOwnCopy(REF, { dataDir })).toBe(false)
    expect(git("branch", "--list", "alacran/*")).toBe("")
    expect(refreshed).toHaveLength(2)
  })

  it("Keep works after the company moved on, and lists only what this chat changed", async () => {
    await start()
    const at = await copyPath()
    writeFileSync(path.join(at, "new.md"), "added\n")
    writeFileSync(path.join(repo, "other.md"), "someone else\n")
    git("add", "-A")
    git("commit", "-qm", "company moved on")
    execFileSync("git", ["-C", at, "merge", "-q", "master"])
    expect(await seen()).toEqual(["new.md"])
    expect((await keepOwnCopyImpl("acme", CHAT, ["new.md"], deps())).ok).toBe(true)
    expect(existsSync(path.join(repo, "other.md"))).toBe(true)
  })

  it("Keep refuses an overlap and changes nothing, and says how to go on", async () => {
    await start()
    writeFileSync(path.join(await copyPath(), "notes.md"), "chat\n")
    writeFileSync(path.join(repo, "notes.md"), "company\n")
    git("commit", "-qam", "company edit")
    const kept = await keepOwnCopyImpl("acme", CHAT, ["notes.md"], deps())
    expect(kept).toMatchObject({ ok: false, message: expect.stringContaining("notes.md") })
    expect(kept.message).toContain("Ask this chat")
    expect(readFileSync(path.join(repo, "notes.md"), "utf-8")).toBe("company\n")
    expect(await hasOwnCopy(REF, { dataDir })).toBe(true)
  })

  it("Keep and Discard refuse a file the person hasn't been shown", async () => {
    await start()
    const at = await copyPath()
    writeFileSync(path.join(at, "new.md"), "added\n")
    expect(await keepOwnCopyImpl("acme", CHAT, [], deps())).toMatchObject({ ok: false, message: expect.stringContaining("since you looked") })
    expect(await discardOwnCopyImpl("acme", CHAT, [], deps())).toMatchObject({ ok: false, message: expect.stringContaining("since you looked") })
    expect(existsSync(path.join(at, "new.md"))).toBe(true)
  })

  it("Keep refuses while the team works in the company, while this chat answers, and off the copy's own branch", async () => {
    await start()
    const at = await copyPath()
    writeFileSync(path.join(at, "new.md"), "added\n")
    const off = _registerTeamForTests("acme")
    expect(await keepOwnCopyImpl("acme", CHAT, ["new.md"], deps())).toEqual({ ok: false, message: TEAM_WORKING })
    off()
    const lock = chatLockFile(REF, { dataDir })
    await acquireLock(lock)
    expect(await keepOwnCopyImpl("acme", CHAT, ["new.md"], deps())).toMatchObject({ ok: false, message: expect.stringContaining("still answering") })
    await releaseLock(lock)
    execFileSync("git", ["-C", at, "checkout", "-qb", "elsewhere"])
    expect(await keepOwnCopyImpl("acme", CHAT, ["new.md"], deps())).toMatchObject({ ok: false, message: expect.stringContaining("branch") })
    expect(existsSync(path.join(repo, "new.md"))).toBe(false)
  })

  it("Discard leaves the company as it was", async () => {
    await start()
    const at = await copyPath()
    writeFileSync(path.join(at, "notes.md"), "v2\n")
    expect((await discardOwnCopyImpl("acme", CHAT, ["notes.md"], deps())).ok).toBe(true)
    expect(readFileSync(path.join(repo, "notes.md"), "utf-8")).toBe("v1\n")
    expect(existsSync(at)).toBe(false)
    expect(await hasOwnCopy(REF, { dataDir })).toBe(false)
  })

  it("a copy whose folder is gone, or whose record can't be read, is never taken for the company folder", async () => {
    await start()
    const at = await copyPath()
    rmSync(at, { recursive: true, force: true })
    await expect(copyFolderFor(REF, { dataDir })).rejects.toThrow(/own copy/)
    expect((await discardOwnCopyImpl("acme", CHAT, [], deps())).ok).toBe(true)
    expect(await copyFolderFor(REF, { dataDir })).toBeNull()
    await start()
    writeFileSync(path.join(dataDir, "acme", "copies", `${CHAT}.json`), "{")
    await expect(readOwnCopy(REF, { dataDir })).rejects.toThrow(/own copy/)
  })
})

describe("a chat can't take unkept work with it", () => {
  const files = () => ({ dataDir, trashRoot: path.join(dir, "trash"), agents: async () => [{ id: "acme", rootPath: repo }] })
  const say = () => appendTurn(REF, { v: 1, id: "11111111-2222-4333-8444-000000000001", role: "user", text: "hi", at: "2026-12-25T09:00:00Z" }, { dataDir })

  it("Delete and Clear refuse while the copy holds changes", async () => {
    await say()
    await start()
    const at = await copyPath()
    writeFileSync(path.join(at, "new.md"), "added\n")
    expect(await deleteChatImpl("acme", CHAT, files())).toEqual({ ok: false, message: UNKEPT })
    expect(await clearChatImpl("acme", CHAT, files())).toEqual({ ok: false, message: UNKEPT })
    expect(existsSync(path.join(at, "new.md"))).toBe(true)
    expect(existsSync(chatFile(REF, { dataDir }))).toBe(true)
  })

  it("Delete takes an unchanged copy with it", async () => {
    await say()
    await start()
    const at = await copyPath()
    expect((await deleteChatImpl("acme", CHAT, files())).ok).toBe(true)
    expect(existsSync(at)).toBe(false)
    expect(await hasOwnCopy(REF, { dataDir })).toBe(false)
  })
})
