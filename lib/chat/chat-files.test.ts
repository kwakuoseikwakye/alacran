import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { readFileSync } from "node:fs"
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { acquireLock, releaseLock } from "@/lib/file-lock"
import { recentTurnsForPrompt } from "./prompt"
import { readSelection, saveSelectionImpl } from "@/lib/chat-engine/selection"
import { appendTurn, chatFile, chatMarksFile, chatLockFile, chatUnreadFile, listChats, markChatUnread, readRecentTurns, type ChatRef } from "./conversation"
import {
  chatFilesView,
  clearChatImpl,
  LAUNCHED_KEY,
  launchResumeScript,
  launchTarget,
  readOpenChat,
  rememberOpenChatImpl,
  resolveLaunchTarget,
  STILL_ANSWERING_CLEAR,
} from "./chat-files"

const CHAT = "cccccccc-2222-4333-8444-555555555555"
const OTHER = "dddddddd-2222-4333-8444-555555555555"
const REF: ChatRef = { companyId: "acme", chatId: CHAT }

let base: string
let chatDir: string
let trash: string
const agents = async () => [{ id: "acme" }]
const deps = () => ({ dataDir: chatDir, trashRoot: trash, stamp: () => "STAMP", agents })

beforeEach(async () => {
  base = await mkdtemp(path.join(os.tmpdir(), "alacran-chat-files-"))
  chatDir = path.join(base, "data", "chats")
  trash = path.join(base, "data", "trash")
})
afterEach(async () => {
  await rm(base, { recursive: true, force: true })
})

const say = (ref: ChatRef, text: string, n = 1) =>
  appendTurn(ref, { v: 1, id: `11111111-2222-4333-8444-${String(n).padStart(12, "0")}`, role: "user", text, at: "2026-12-10T09:00:00Z" }, { dataDir: chatDir })

describe("AC2: the app reopens on the chat that was open", () => {
  it("launchTarget: the chat, a new chat, the newest chat, or the picker", () => {
    const ids = ["acme"]
    expect(launchTarget({ companyId: "acme", chatId: CHAT }, ids, true)).toBe(`/c/acme/chat/${CHAT}`)
    expect(launchTarget({ companyId: "acme", chatId: CHAT }, ids, false)).toBe("/c/acme/chat")
    expect(launchTarget({ companyId: "acme", chatId: "new" }, ids, false)).toBe("/c/acme/chat/new")
    expect(launchTarget({ companyId: "gone", chatId: CHAT }, ids, true)).toBeNull()
    expect(launchTarget(null, ids, false)).toBeNull()
  })

  it("rememberOpenChatImpl writes the pointer owner-only, and resolveLaunchTarget follows it", async () => {
    expect(await resolveLaunchTarget(["acme"], deps())).toBeNull()
    await say(REF, "hello")
    expect(await rememberOpenChatImpl("acme", CHAT, deps())).toEqual({ ok: true })
    const file = path.join(chatDir, "open-chat.json")
    expect((await stat(file)).mode & 0o777).toBe(0o600)
    expect(await readOpenChat(deps())).toEqual({ companyId: "acme", chatId: CHAT })
    expect(await resolveLaunchTarget(["acme"], deps())).toBe(`/c/acme/chat/${CHAT}`)
    // The chat is gone: the company's newest chat.
    await rm(chatFile(REF, { dataDir: chatDir }))
    expect(await resolveLaunchTarget(["acme"], deps())).toBe("/c/acme/chat")
    // The company is gone: the picker.
    expect(await resolveLaunchTarget([], deps())).toBeNull()
    // A brand-new chat, whose typed draft is what comes back.
    expect(await rememberOpenChatImpl("acme", "new", deps())).toEqual({ ok: true })
    expect(await resolveLaunchTarget(["acme"], deps())).toBe("/c/acme/chat/new")
  })

  it("rememberOpenChatImpl refuses a bad company id, a chat id that isn't one, and an unregistered company, and writes nothing", async () => {
    expect((await rememberOpenChatImpl("../x", CHAT, deps())).ok).toBe(false)
    expect((await rememberOpenChatImpl("acme", "../../etc", deps())).ok).toBe(false)
    expect((await rememberOpenChatImpl("ghost", CHAT, deps())).ok).toBe(false)
    await expect(stat(path.join(chatDir, "open-chat.json"))).rejects.toThrow()
  })

  it("an unreadable or wrong-shaped pointer is no pointer", async () => {
    await mkdir(chatDir, { recursive: true })
    await writeFile(path.join(chatDir, "open-chat.json"), "{nope")
    expect(await resolveLaunchTarget(["acme"], deps())).toBeNull()
    await writeFile(path.join(chatDir, "open-chat.json"), JSON.stringify({ companyId: "acme", chatId: "../../x" }))
    expect(await resolveLaunchTarget(["acme"], deps())).toBeNull()
  })

  function load(script: string, pathname: string, storage: Map<string, string>) {
    const replaced: string[] = []
    const location = { pathname, replace: (to: string) => void replaced.push(to) }
    const sessionStorage = { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => void storage.set(k, v) }
    new Function("location", "sessionStorage", script)(location, sessionStorage)
    return replaced
  }

  it("the launch script: the first load of a window at / goes to the chat; a reload, another page or no target never does", () => {
    const script = launchResumeScript(`/c/acme/chat/${CHAT}`)
    const win = new Map<string, string>()
    expect(load(script, "/", win)).toEqual([`/c/acme/chat/${CHAT}`])
    expect(win.get(LAUNCHED_KEY)).toBe("1")
    // Reload, or "All companies" landing back at / in the same window.
    expect(load(script, "/", win)).toEqual([])
    // A first load somewhere else uses the launch up.
    const other = new Map<string, string>()
    expect(load(script, "/c/x/files", other)).toEqual([])
    expect(load(script, "/", other)).toEqual([])
    // Nothing to resume (a fresh install goes to /welcome as it always did).
    expect(load(launchResumeScript(null), "/", new Map())).toEqual([])
  })

  it("a target can never close the script it is in", () => {
    const script = launchResumeScript("/c/x</script><script>alert(1)</script>")
    expect(script).not.toContain("</script>")
    expect(load(script, "/", new Map())).toEqual(["/c/x</script><script>alert(1)</script>"])
  })

  it("the root layout's blocking script carries it", () => {
    const layout = readFileSync(path.join(process.cwd(), "app/layout.tsx"), "utf-8")
    expect(layout).toContain("launchResumeScript(launch)")
    expect(layout).toContain("resolveLaunchTarget(agents.map((a) => a.id))")
  })
})

describe("AC7: Clear chat", () => {
  it("moves the chat's file to the app trash, takes it out of the list, drops its unread marker, and touches nothing else", async () => {
    await say(REF, "first chat")
    await say({ companyId: "acme", chatId: OTHER }, "second chat")
    await markChatUnread(REF, { dataDir: chatDir })
    const bytes = await readFile(chatFile(REF, { dataDir: chatDir }))
    const others = { "chat-models.json": '{"acme":"opus"}', "ai-limits.json": '{"claude-code":[]}', "send-later.json": '{"v":1,"entries":[]}' }
    for (const [name, text] of Object.entries(others)) await writeFile(path.join(chatDir, name), text)

    expect(await clearChatImpl("acme", CHAT, deps())).toEqual({ ok: true, message: "Chat cleared." })

    expect(await readFile(path.join(trash, `STAMP-chat-acme-${CHAT}.jsonl`))).toEqual(bytes)
    await expect(stat(chatFile(REF, { dataDir: chatDir }))).rejects.toThrow()
    await expect(stat(chatUnreadFile(REF, { dataDir: chatDir }))).rejects.toThrow()
    await expect(stat(chatLockFile(REF, { dataDir: chatDir }))).rejects.toThrow()
    expect((await listChats("acme", { dataDir: chatDir })).map((c) => c.chatId)).toEqual([OTHER])
    for (const [name, text] of Object.entries(others)) expect(await readFile(path.join(chatDir, name), "utf-8")).toBe(text)
    // The new chat that follows has no earlier conversation for the AI.
    expect(recentTurnsForPrompt(await readRecentTurns({ companyId: "acme", chatId: "eeeeeeee-2222-4333-8444-555555555555" }, {}, { dataDir: chatDir }))).toBe("")
    expect(recentTurnsForPrompt(await readRecentTurns(REF, {}, { dataDir: chatDir }))).toBe("")
  })

  it("a chat already gone counts as cleared; a bad id or an unknown company is refused", async () => {
    expect((await clearChatImpl("acme", CHAT, deps())).ok).toBe(true)
    expect((await clearChatImpl("acme", "../../x", deps())).ok).toBe(false)
    expect((await clearChatImpl("ghost", CHAT, deps())).ok).toBe(false)
  })
})

describe("AC8: Clear is refused while an answer is being written", () => {
  it("the chat's lock is held: one plain sentence and nothing moves", async () => {
    await say(REF, "hello")
    const lock = chatLockFile(REF, { dataDir: chatDir })
    expect(await acquireLock(lock)).toBe(true)
    try {
      expect(await clearChatImpl("acme", CHAT, deps())).toEqual({ ok: false, message: STILL_ANSWERING_CLEAR })
      expect(STILL_ANSWERING_CLEAR).toMatch(/^[A-Z][^\n]*\.$/)
      await stat(chatFile(REF, { dataDir: chatDir }))
      expect(await readdir(trash).catch(() => [])).toEqual([])
    } finally {
      await releaseLock(lock)
    }
  })
})

describe("chatFilesView", () => {
  it("lists the chats that exist; empty for a company with none; null when it can't tell", async () => {
    expect(await chatFilesView(REF, 0, false, { dataDir: chatDir })).toEqual({ earlier: false, chats: new Set() })
    await say(REF, "hi")
    expect((await chatFilesView({ companyId: "acme", chatId: "new" }, 0, false, { dataDir: chatDir })).chats).toEqual(new Set([CHAT]))
    expect(await chatFilesView({ companyId: "../x", chatId: CHAT }, 0, false, { dataDir: chatDir })).toEqual({ earlier: false, chats: null })
  })
})

describe("AC14: nothing leaves, and it all stays in app data", () => {
  it("no network code in the new files", () => {
    for (const rel of ["lib/chat/chat-files.ts", "lib/chat/chat-actions.ts", "components/os/chat/chat-controls.tsx"]) {
      const src = readFileSync(path.join(process.cwd(), rel), "utf-8")
      expect(src).not.toMatch(/fetch\(|http:|https:/)
    }
  })

  it("the trash and the pointer default to the app's data folder, never a company", () => {
    const src = readFileSync(path.join(process.cwd(), "lib/chat/chat-files.ts"), "utf-8")
    expect(src).toContain("deps.trashRoot ?? trashDir()")
    expect(src).toContain("path.join(chatsRoot({ dataDir: deps.dataDir }), OPEN_CHAT_FILE)")
    const ops = readFileSync(path.join(process.cwd(), "lib/file-ops-impl.ts"), "utf-8")
    expect(ops).toMatch(/export function trashDir\(\): string \{\n\s+return dataPath\("trash"\)/)
  })
})

describe("clearChatImpl and the marks file", () => {
  it("removes the marks file and keeps the chat's AI choice", async () => {
    await say(REF, "hello")
    await writeFile(chatMarksFile(REF, { dataDir: chatDir }), "{}")
    expect((await clearChatImpl("acme", CHAT, deps())).ok).toBe(true)
    await expect(stat(chatMarksFile(REF, { dataDir: chatDir }))).rejects.toThrow()
    expect((await saveSelectionImpl(REF, { agentId: "claude-code", model: "opus", level: "ask" }, "chat", { dataDir: chatDir, agents: async () => [{ id: "acme" }] })).ok).toBe(true)
    await writeFile(chatMarksFile(REF, { dataDir: chatDir }), "{}")
    await clearChatImpl("acme", CHAT, deps())
    expect(await readSelection(REF, [{ agentId: "claude-code", label: "C", version: null, levels: ["ask"], models: [{ id: "opus", label: "O", efforts: [], suggested: true, supportsAuto: true }] }], { dataDir: chatDir })).toMatchObject({ source: "chat" })
  })
})
