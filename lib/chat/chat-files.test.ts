import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { readFileSync } from "node:fs"
import { mkdir, mkdtemp, readFile, readdir, rm, stat, utimes, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { acquireLock, releaseLock } from "@/lib/file-lock"
import { readSelection, saveSelectionImpl } from "@/lib/chat-engine/selection"
import { chatAskingFile, markChatAsking, appendTurn, chatArchivedFile, chatFile, chatMarksFile, chatLockFile, chatPinnedFile, chatUnreadFile, hasArchivedChats, LIST_MAX_CHATS, listChats, markChatArchived, markChatUnread, readRecentTurns, type ChatRef } from "./conversation"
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
  STILL_ANSWERING_DELETE,
  archiveChatImpl,
  deleteChatImpl,
  searchChatsImpl,
  SEARCH_MAX_RESULTS,
  unarchiveChatImpl,
  pinChatImpl,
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
    await markChatAsking(REF, "approval", { dataDir: chatDir })
    const bytes = await readFile(chatFile(REF, { dataDir: chatDir }))
    const others = { "chat-models.json": '{"acme":"opus"}', "ai-limits.json": '{"claude-code":[]}', "send-later.json": '{"v":1,"entries":[]}' }
    for (const [name, text] of Object.entries(others)) await writeFile(path.join(chatDir, name), text)

    expect(await clearChatImpl("acme", CHAT, deps())).toEqual({ ok: true, message: "Chat cleared." })

    expect(await readFile(path.join(trash, `STAMP-chat-acme-${CHAT}.jsonl`))).toEqual(bytes)
    await expect(stat(chatFile(REF, { dataDir: chatDir }))).rejects.toThrow()
    await expect(stat(chatUnreadFile(REF, { dataDir: chatDir }))).rejects.toThrow()
    await expect(stat(chatAskingFile(REF, { dataDir: chatDir }))).rejects.toThrow()
    await expect(stat(chatLockFile(REF, { dataDir: chatDir }))).rejects.toThrow()
    expect((await listChats("acme", { dataDir: chatDir })).map((c) => c.chatId)).toEqual([OTHER])
    for (const [name, text] of Object.entries(others)) expect(await readFile(path.join(chatDir, name), "utf-8")).toBe(text)
    // The new chat that follows has no earlier conversation for the AI.
    expect(await readRecentTurns({ companyId: "acme", chatId: "eeeeeeee-2222-4333-8444-555555555555" }, {}, { dataDir: chatDir })).toEqual([])
    expect(await readRecentTurns(REF, {}, { dataDir: chatDir })).toEqual([])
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
    for (const rel of ["lib/chat/chat-files.ts", "lib/chat/chat-actions.ts", "components/os/chat/chat-controls.tsx", "components/os/sidebar-chats.tsx"]) {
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

const id = (n: number) => `${String(n).padStart(8, "0")}-2222-4333-8444-555555555555`
const ref = (n: number): ChatRef => ({ companyId: "acme", chatId: id(n) })
const exists = (p: string) => stat(p).then(() => true, () => false)
const answerTo = (r: ChatRef, text: string) =>
  appendTurn(r, { v: 1, id: "a-1", role: "assistant", replyTo: "u-1", status: "finished", text, sources: [], cards: [], executorId: "claude-code", at: "2026-12-10T09:00:01Z" }, { dataDir: chatDir })
/** Chat n's file last changed n minutes after a fixed time, so newest-first order is n descending. */
const age = (r: ChatRef, n: number) => utimes(chatFile(r, { dataDir: chatDir }), 1_800_000_000 + n * 60, 1_800_000_000 + n * 60)

describe("AC4: Delete moves the chat to the app trash and drops every marker", () => {
  it("same rename and name as Clear, never unlinked; unread, marks, archived and lock gone; out of the list", async () => {
    await say(REF, "first chat")
    await say({ companyId: "acme", chatId: OTHER }, "second chat")
    const convo = { dataDir: chatDir }
    await markChatUnread(REF, convo)
    await markChatArchived(REF, convo)
    await writeFile(chatMarksFile(REF, convo), '{"title":"Kept"}')
    const bytes = await readFile(chatFile(REF, convo))

    expect(await deleteChatImpl("acme", CHAT, deps())).toEqual({ ok: true, message: "Chat deleted. It's in Alacrán's trash." })

    expect(await readFile(path.join(trash, `STAMP-chat-acme-${CHAT}.jsonl`))).toEqual(bytes)
    for (const file of [chatFile(REF, convo), chatUnreadFile(REF, convo), chatMarksFile(REF, convo), chatArchivedFile(REF, convo), chatLockFile(REF, convo)]) {
      expect(await exists(file)).toBe(false)
    }
    expect((await listChats("acme", convo)).map((c) => c.chatId)).toEqual([OTHER])
    expect(await listChats("acme", convo, undefined, true)).toEqual([])
  })

  it("Clear now drops the archive marker too", async () => {
    await say(REF, "hello")
    await markChatArchived(REF, { dataDir: chatDir })
    expect((await clearChatImpl("acme", CHAT, deps())).ok).toBe(true)
    expect(await exists(chatArchivedFile(REF, { dataDir: chatDir }))).toBe(false)
  })
})

describe("AC6: Delete is refused while an answer is being written", () => {
  it("lock held: its own sentence (never 'cleared'), nothing moves, the trash stays empty", async () => {
    await say(REF, "hello")
    const lock = chatLockFile(REF, { dataDir: chatDir })
    expect(await acquireLock(lock)).toBe(true)
    try {
      const res = await deleteChatImpl("acme", CHAT, deps())
      expect(res).toEqual({ ok: false, message: STILL_ANSWERING_DELETE })
      expect(res.message).not.toMatch(/cleared/)
      expect(res.message).toMatch(/nothing was deleted/)
      expect(await exists(chatFile(REF, { dataDir: chatDir }))).toBe(true)
      expect(await readdir(trash).catch(() => [])).toEqual([])
    } finally {
      await releaseLock(lock)
    }
  })
})

describe("AC8: Archive", () => {
  it("works while an answer holds the lock, never stops it, and touches neither the chat file nor its marks", async () => {
    await say(REF, "hello")
    const convo = { dataDir: chatDir }
    await writeFile(chatMarksFile(REF, convo), '{"title":"Kept"}')
    const before = [await readFile(chatFile(REF, convo)), await readFile(chatMarksFile(REF, convo))]
    const lock = chatLockFile(REF, convo)
    expect(await acquireLock(lock)).toBe(true)
    try {
      expect(await archiveChatImpl("acme", CHAT, deps())).toEqual({ ok: true, message: "Chat archived. Find it under Archived." })
      expect(await exists(lock)).toBe(true)
    } finally {
      await releaseLock(lock)
    }
    expect([await readFile(chatFile(REF, convo)), await readFile(chatMarksFile(REF, convo))]).toEqual(before)
    expect(await exists(chatArchivedFile(REF, convo))).toBe(true)
    expect(await listChats("acme", convo)).toEqual([])
    // Twice is fine.
    expect((await archiveChatImpl("acme", CHAT, deps())).ok).toBe(true)
  })

  it("refuses a chat whose file is gone, and writes no marker", async () => {
    await mkdir(path.join(chatDir, "acme", "assistant"), { recursive: true })
    expect(await archiveChatImpl("acme", CHAT, deps())).toEqual({ ok: false, message: "That chat isn't there any more." })
    expect(await exists(chatArchivedFile(REF, { dataDir: chatDir }))).toBe(false)
  })
})

describe("pinning a chat", () => {
  const convo = () => ({ dataDir: chatDir })
  it("pins and unpins; archiving or deleting a pinned chat unpins it", async () => {
    await say(REF, "hello")
    expect(await pinChatImpl("acme", CHAT, true, deps())).toEqual({ ok: true, message: "Chat pinned to the top." })
    expect((await listChats("acme", convo()))[0].pinned).toBe(true)
    expect(await pinChatImpl("acme", CHAT, false, deps())).toEqual({ ok: true, message: "Chat unpinned." })
    expect((await listChats("acme", convo()))[0].pinned).toBeUndefined()
    for (const leave of [archiveChatImpl, deleteChatImpl]) {
      await pinChatImpl("acme", CHAT, true, deps())
      expect((await leave("acme", CHAT, deps())).ok).toBe(true)
      expect(await exists(chatPinnedFile(REF, convo()))).toBe(false)
    }
  })
  it("refuses a chat that is gone, a bad id and an unknown company", async () => {
    for (const [company, chat] of [["acme", CHAT], ["acme", "../x"], ["ghost", CHAT]]) expect((await pinChatImpl(company, chat, true, deps())).ok).toBe(false)
  })
})

describe("Clear on a chat that was set up or pinned", () => {
  const convo = () => ({ dataDir: chatDir })
  it("empties it but keeps the chat: its name, icon, focus, instruction and pin; reactions go with the messages", async () => {
    await say(REF, "hello")
    const setup = { v: 1, title: "Sales helper", icon: "megaphone", focus: { kind: "department", id: "funnel" }, instruction: "Be brief." }
    await writeFile(chatMarksFile(REF, convo()), JSON.stringify({ ...setup, reactions: { "0000000a-2222-4333-8444-555555555555#0": ["👍"] } }))
    await pinChatImpl("acme", CHAT, true, deps())
    expect(await clearChatImpl("acme", CHAT, deps())).toEqual({ ok: true, message: "Chat cleared.", kept: true })
    expect(await readdir(trash)).toEqual([`STAMP-chat-acme-${CHAT}.jsonl`])
    expect(await readRecentTurns(REF, {}, convo())).toEqual([])
    expect((await listChats("acme", convo()))[0]).toMatchObject({ chatId: CHAT, title: "Sales helper", icon: "megaphone", pinned: true })
    expect(JSON.parse(await readFile(chatMarksFile(REF, convo()), "utf-8"))).toEqual({ ...setup, reactions: {}, pins: [], reactedSince: [] })
  })
  it("a chat only its first message had named keeps that name", async () => {
    await say(REF, "Plan the spring menu")
    await pinChatImpl("acme", CHAT, true, deps())
    await clearChatImpl("acme", CHAT, deps())
    expect((await listChats("acme", convo()))[0].title).toBe("Plan the spring menu")
    // Cleared again while empty and unnamed, it isn't named "New chat" for good.
    await writeFile(chatMarksFile(REF, convo()), "{}")
    await clearChatImpl("acme", CHAT, { ...deps(), stamp: () => "STAMP2" })
    expect(JSON.parse(await readFile(chatMarksFile(REF, convo()), "utf-8")).title).toBeUndefined()
  })
  it("Delete still removes a chat that was set up", async () => {
    await say(REF, "hello")
    await writeFile(chatMarksFile(REF, convo()), JSON.stringify({ v: 1, icon: "megaphone" }))
    expect(await deleteChatImpl("acme", CHAT, deps())).toEqual({ ok: true, message: "Chat deleted. It's in Alacrán's trash." })
    expect(await exists(chatFile(REF, convo()))).toBe(false)
    expect(await exists(chatMarksFile(REF, convo()))).toBe(false)
  })
})

describe("AC9: Archived lists, and Unarchive puts a chat back in its own place", () => {
  it("lists only archived chats newest first; Unarchive returns one at its own last-updated position", async () => {
    const convo = { dataDir: chatDir }
    for (const n of [1, 2, 3, 4]) {
      await say(ref(n), `chat ${n}`)
      await age(ref(n), n)
    }
    expect(await hasArchivedChats("acme", convo)).toBe(false)
    for (const n of [2, 3]) expect((await archiveChatImpl("acme", id(n), deps())).ok).toBe(true)
    expect(await hasArchivedChats("acme", convo)).toBe(true)
    expect((await listChats("acme", convo, undefined, true)).map((c) => c.chatId)).toEqual([id(3), id(2)])
    expect((await listChats("acme", convo)).map((c) => c.chatId)).toEqual([id(4), id(1)])

    expect(await unarchiveChatImpl("acme", id(3), deps())).toEqual({ ok: true, message: "Chat moved back to your chats." })
    expect((await listChats("acme", convo)).map((c) => c.chatId)).toEqual([id(4), id(3), id(1)])
    expect((await listChats("acme", convo, undefined, true)).map((c) => c.chatId)).toEqual([id(2)])
    // Unarchiving a chat that isn't archived is fine.
    expect((await unarchiveChatImpl("acme", id(3), deps())).ok).toBe(true)
  })

  it("hasArchivedChats ignores an orphan marker, and is false for a company with no folder", async () => {
    expect(await hasArchivedChats("acme", { dataDir: chatDir })).toBe(false)
    await mkdir(path.join(chatDir, "acme", "assistant"), { recursive: true })
    await writeFile(path.join(chatDir, "acme", "assistant", `${CHAT}.archived`), "")
    expect(await hasArchivedChats("acme", { dataDir: chatDir })).toBe(false)
    expect(await hasArchivedChats("../x", { dataDir: chatDir })).toBe(false)
  })
})

describe("AC12: Search chats", () => {
  it("matches user text, assistant text and a stored title, case-insensitively, newest first, archived ones labelled", async () => {
    const convo = { dataDir: chatDir }
    await say(ref(1), "Can you plan the Harvest dinner for Friday?")
    await age(ref(1), 1)
    await say(ref(2), "hello")
    await answerTo(ref(2), "I drafted the HARVEST menu.")
    await age(ref(2), 2)
    await say(ref(3), "nothing related")
    await writeFile(chatMarksFile(ref(3), convo), '{"title":"Harvest fork"}')
    await age(ref(3), 3)
    await say(ref(4), "unrelated too")
    await age(ref(4), 4)
    await markChatArchived(ref(1), convo)

    const res = await searchChatsImpl("acme", "  harvest ", deps())
    expect(res).toEqual({
      ok: true,
      results: [
        { chatId: id(3), title: "Harvest fork", snippet: "", archived: false },
        { chatId: id(2), title: "hello", snippet: "I drafted the HARVEST menu.", archived: false },
        { chatId: id(1), title: "Can you plan the Harvest dinner for Friday?", snippet: "Can you plan the Harvest dinner for Friday?", archived: true },
      ],
    })
  })

  it("gives a snippet around a mid-text match with an ellipsis at both cut ends", async () => {
    const long = `${"a".repeat(80)} the secret word is pineapple and then ${"b".repeat(120)}`
    await say(ref(1), long)
    const res = await searchChatsImpl("acme", "PINEAPPLE", deps())
    if (!res.ok) throw new Error(res.message)
    const snippet = res.results[0].snippet
    expect(snippet.startsWith("…")).toBe(true)
    expect(snippet.endsWith("…")).toBe(true)
    expect(snippet).toContain("pineapple")
    expect(snippet.length).toBeLessThan(long.length)
  })

  it("finds a chat past the list cap", async () => {
    for (let n = 1; n <= LIST_MAX_CHATS + 5; n++) {
      await say(ref(n), n === 1 ? "the oldest one mentions zebras" : `chat ${n}`)
      await age(ref(n), n)
    }
    expect((await listChats("acme", { dataDir: chatDir })).some((c) => c.chatId === id(1))).toBe(false)
    const res = await searchChatsImpl("acme", "zebras", deps())
    expect(res.ok && res.results.map((r) => r.chatId)).toEqual([id(1)])
  })

  it("no match, an empty or whitespace query: an empty list; another company's chats are never read", async () => {
    await say(ref(1), "hello")
    await say({ companyId: "beta", chatId: id(2) }, "hello from beta")
    const twoCompanies = { ...deps(), agents: async () => [{ id: "acme" }, { id: "beta" }] }
    expect(await searchChatsImpl("acme", "zzz", twoCompanies)).toEqual({ ok: true, results: [] })
    expect(await searchChatsImpl("acme", "   ", twoCompanies)).toEqual({ ok: true, results: [] })
    expect(await searchChatsImpl("acme", "", twoCompanies)).toEqual({ ok: true, results: [] })
    const res = await searchChatsImpl("acme", "hello", twoCompanies)
    expect(res.ok && res.results.map((r) => r.chatId)).toEqual([id(1)])
  })
})

describe("AC13: Search is capped and stays plain file reads", () => {
  it(`35 matching chats return exactly ${SEARCH_MAX_RESULTS}`, async () => {
    for (let n = 1; n <= 35; n++) await say(ref(n), `budget item ${n}`)
    const res = await searchChatsImpl("acme", "budget", deps())
    expect(res.ok && res.results).toHaveLength(30)
    expect(SEARCH_MAX_RESULTS).toBe(30)
  })

  it("an over-long query is refused in a sentence", async () => {
    const res = await searchChatsImpl("acme", "x".repeat(201), deps())
    expect(res).toEqual({ ok: false, message: expect.stringMatching(/^[A-Z][^\n]*\.$/) })
  })

  it("chat-files.ts runs nothing: no subprocess, no git", () => {
    const src = readFileSync(path.join(process.cwd(), "lib/chat/chat-files.ts"), "utf-8")
    expect(src).not.toMatch(/child_process|execFile|spawn\(|from "@\/lib\/git|commitFile/)
  })
})

describe("AC14: forged ids are refused, touch nothing and never throw", () => {
  const bad: Array<[unknown, unknown]> = [["../x", CHAT], ["acme", "../../x"], [42, CHAT], ["ghost", CHAT], ["acme", null]]
  it.each([
    ["delete", deleteChatImpl],
    ["archive", archiveChatImpl],
    ["unarchive", unarchiveChatImpl],
  ] as const)("%s", async (_name, impl) => {
    await say(REF, "hello")
    await markChatArchived(REF, { dataDir: chatDir })
    for (const [c, chat] of bad) {
      const res = await impl(c as string, chat as string, deps())
      expect(res).toEqual({ ok: false, message: expect.any(String) })
    }
    expect(await exists(chatFile(REF, { dataDir: chatDir }))).toBe(true)
    expect(await exists(chatArchivedFile(REF, { dataDir: chatDir }))).toBe(true)
    expect(await readdir(trash).catch(() => [])).toEqual([])
  })

  it("search", async () => {
    for (const [c, q] of [["../x", "a"], [123, "a"], ["acme", 5], ["ghost", "a"]] as Array<[unknown, unknown]>) {
      expect((await searchChatsImpl(c as string, q as string, deps())).ok).toBe(false)
    }
  })
})
