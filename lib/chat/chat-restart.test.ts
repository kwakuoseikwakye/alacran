import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdir, readFile, rm, stat, unlink, writeFile } from "node:fs/promises"
import path from "node:path"
import { fenceUntrusted } from "@/lib/company-commands/prefetch/untrusted-fence"
import { _resetForTests, closeAll, startChat, subscribe, type EngineDeps } from "@/lib/chat-engine/sessions"
import { saveSelectionImpl } from "@/lib/chat-engine/selection"
import { transcriptForSeed } from "@/lib/chat-engine/seed"
import { appendTurn, chatFile, chatLockFile, READ_ALL, readRecentTurns, type ChatRef } from "./conversation"
import { chatFilesView } from "./chat-files"
import { buildThread, type AssistantTurn, type ChatTurn, type UserTurn } from "./thread"
import { claudeLines, makeHarness, promptOf, until, type Harness } from "./test-chat-harness"

/** The answer path's text events, as the page would see them. */
function texts(): { list: string[]; off: () => void } {
  const list: string[] = []
  const off = subscribe(REF, (e) => void (e.type === "text" && list.push(e.text)))
  return { list, off }
}

const CHAT = "cccccccc-2222-4333-8444-555555555555"
const REF: ChatRef = { companyId: "acme", chatId: CHAT }
const id = (n: number) => `11111111-2222-4333-8444-${String(n).padStart(12, "0")}`

let h: Harness
beforeEach(async () => {
  h = await makeHarness()
})
afterEach(async () => {
  _resetForTests()
  await rm(h.base, { recursive: true, force: true })
})

const convo = () => ({ dataDir: h.chatDir })
const user = (n: number, text: string, at: string, extra: Partial<UserTurn> = {}): UserTurn => ({ v: 1, id: id(n), role: "user", text, at, ...extra })
const reply = (n: number, to: number, status: AssistantTurn["status"], text: string, at: string, extra: Partial<AssistantTurn> = {}): AssistantTurn => ({
  v: 1, id: id(n), role: "assistant", replyTo: id(to), status, text, sources: [], cards: [], executorId: "claude-code", at, ...extra,
})

/** One message through the real answer path, answered by a fake Claude Code. */
async function exchange(d: EngineDeps, turnId: string, text: string, answerText: string) {
  const before = h.spawns.length
  const started = await startChat({ companyId: "acme", chatId: CHAT, turnId, text }, d)
  if (!started.ok) throw new Error(started.message)
  await until(() => h.spawns.length > before)
  const s = h.spawns[h.spawns.length - 1]
  for (const line of claudeLines(answerText)) s.child.out(line)
  s.child.close(0)
  await started.done
  return s
}

describe("AC1: a chat reads back after a restart as it was on screen", () => {
  it("order, every status, the unanswered message, chips and cards all come back from a fresh read", async () => {
    const turns: ChatTurn[] = [
      user(1, "What do we sell?", "2026-12-10T09:00:00Z"),
      reply(2, 1, "finished", "Cakes.", "2026-12-10T09:00:05Z", {
        sources: [{ path: "docs/menu.md", name: "Menu", date: "2026-12-01" }],
        cards: [
          { kind: "action", actionId: "act-1", summary: "Post the menu" },
          { kind: "note", text: "A note." },
        ],
      }),
      user(3, "Longer please", "2026-12-10T09:01:00Z"),
      reply(4, 3, "stopped", "Half of", "2026-12-10T09:01:04Z"),
      user(5, "Again", "2026-12-10T09:02:00Z"),
      reply(6, 5, "failed", "", "2026-12-10T09:02:03Z", { failure: { kind: "signed-out", message: "Sign in again." } }),
      user(7, "And now?", "2026-12-10T09:03:00Z"),
    ]
    for (const t of turns) await appendTurn(REF, t, convo())
    const shown = buildThread(turns)

    // The restart: nothing from before but the file.
    const reread = buildThread(await readRecentTurns(REF, {}, { dataDir: h.chatDir }))
    expect(reread).toEqual(shown)
    expect(reread.map((e) => [e.user.text, e.answer?.status ?? null, e.interrupted])).toEqual([
      ["What do we sell?", "finished", false],
      ["Longer please", "stopped", false],
      ["Again", "failed", false],
      ["And now?", null, true],
    ])
    expect(reread[0].answer?.sources).toEqual([{ path: "docs/menu.md", name: "Menu", date: "2026-12-01" }])
    expect(reread[0].answer?.cards.map((c) => c.kind)).toEqual(["action", "note"])
  })
})

describe("AC4: an answer cut off by a quit", () => {
  const lastAnswer = async () => (await readRecentTurns(REF, READ_ALL, convo())).filter((t): t is AssistantTurn => t.role === "assistant").pop()

  it("the exit flush keeps the words already shown, as stopped, with the chat's model", async () => {
    await mkdir(h.chatDir, { recursive: true })
    await writeFile(path.join(h.chatDir, "chat-models.json"), JSON.stringify({ acme: "opus" }))
    const shown = texts()
    const started = await startChat({ companyId: "acme", chatId: CHAT, turnId: id(1), text: "Tell me a lot" }, h.deps())
    if (!started.ok) throw new Error(started.message)
    await until(() => h.spawns.length === 1)
    const s = h.spawns[0]
    for (const line of claudeLines("Half an ans", 1).slice(0, 3)) s.child.out(line)
    await until(() => shown.list.length > 0)

    closeAll()

    expect(await lastAnswer()).toMatchObject({ replyTo: id(1), status: "stopped", text: "Half an ans", model: "opus" })
    const turns = await readRecentTurns(REF, READ_ALL, convo())
    expect(buildThread(turns)[0]).toMatchObject({ interrupted: false, answer: { status: "stopped" } })

    // A close after the flush changes nothing about the message; Try again answers that same message once.
    s.child.close(0)
    await started.done
    await exchange(h.deps(), id(1), "Tell me a lot", "The whole answer.")
    const after = await readRecentTurns(REF, READ_ALL, convo())
    expect(after.filter((t) => t.role === "user")).toHaveLength(1)
    expect(buildThread(after)[0].answer).toMatchObject({ status: "finished", text: "The whole answer." })
  })

  it("with the chat file gone, the flush creates nothing", async () => {
    const shown = texts()
    const started = await startChat({ companyId: "acme", chatId: CHAT, turnId: id(1), text: "hello" }, h.deps())
    if (!started.ok) throw new Error(started.message)
    await until(() => h.spawns.length === 1)
    for (const line of claudeLines("Some words", 1).slice(0, 3)) h.spawns[0].child.out(line)
    await until(() => shown.list.length > 0)
    await unlink(chatFile(REF, convo()))
    closeAll()
    await expect(stat(chatFile(REF, convo()))).rejects.toThrow()
    h.spawns[0].child.close(0)
    await started.done
  })

  it("an answer with nothing shown yet is left to read as interrupted", async () => {
    const started = await startChat({ companyId: "acme", chatId: CHAT, turnId: id(1), text: "hello" }, h.deps())
    if (!started.ok) throw new Error(started.message)
    await until(() => h.spawns.length === 1)
    closeAll()
    expect(buildThread(await readRecentTurns(REF, READ_ALL, convo()))[0]).toMatchObject({ answer: null, interrupted: true })
    h.spawns[0].child.close(0)
    await started.done
  })

  it("a quit after the run ends but before the answer is saved never marks a complete answer as stopped", async () => {
    // Source chips are the work between the run's end and the save: hold them open, then quit.
    let release = () => {}
    let chipsAsked = false
    const execFile = () => {
      chipsAsked = true
      return new Promise<{ stdout: string; stderr: string }>((r) => (release = () => r({ stdout: "# Pricing\n", stderr: "" })))
    }
    const started = await startChat({ companyId: "acme", chatId: CHAT, turnId: id(1), text: "Prices?" }, h.deps({ execFile }))
    if (!started.ok) throw new Error(started.message)
    await until(() => h.spawns.length === 1)
    for (const line of claudeLines("From 900 cedis.\n<sources>\ndocs/decisions/2026-12-01-pricing.md\n</sources>")) h.spawns[0].child.out(line)
    h.spawns[0].child.close(0)
    await until(() => chipsAsked)

    closeAll()
    expect(await lastAnswer()).toBeUndefined()

    release()
    await started.done
    const answers = (await readRecentTurns(REF, READ_ALL, convo())).filter((t) => t.role === "assistant")
    expect(answers).toHaveLength(1)
    expect(answers[0]).toMatchObject({ status: "finished", text: "From 900 cedis." })
  })

  it("a lock left by a server that is gone never refuses the first message after reopening", async () => {
    await mkdir(path.dirname(chatLockFile(REF, convo())), { recursive: true })
    // A pid no process has: the server that held it is gone.
    await writeFile(chatLockFile(REF, convo()), "2147483646")
    const started = await startChat({ companyId: "acme", chatId: CHAT, turnId: id(1), text: "hello" }, h.deps())
    expect(started.ok).toBe(true)
    if (started.ok) {
      await until(() => h.spawns.length === 1)
      h.spawns[0].child.close(0)
      await started.done
    }
  })
})

describe("AC5: the agent is given the same conversation after a restart, and after a model switch", () => {
  const expectedBlock = (turns: ChatTurn[]) => `The conversation so far, oldest first:\n${fenceUntrusted(transcriptForSeed(turns, "The person"), "0123456789abcdef")}`

  it("a fresh read gives the same fenced conversation, on one model and then on another", async () => {
    await exchange(h.deps(), id(1), "What do we sell?", "Cakes for weddings.")
    await exchange(h.deps(), id(3), "Who buys them?", "Couples in Accra.")
    const before = await readRecentTurns(REF, {}, convo())
    expect(before).toHaveLength(4)

    // Restart: new deps, nothing in memory but the file.
    const third = await exchange(h.deps(), id(5), "And the price?", "From 900 cedis.")
    expect(promptOf(third)).toContain(expectedBlock(before))
    expect(promptOf(third)).toContain("The person: What do we sell?")

    // The same transcript, then the chat switched to another model between two messages.
    const copy = await makeHarness()
    try {
      await mkdir(path.dirname(chatFile(REF, { dataDir: copy.chatDir })), { recursive: true })
      await writeFile(chatFile(REF, { dataDir: copy.chatDir }), await readFile(chatFile(REF, convo())))
      const turnsNow = await readRecentTurns(REF, {}, { dataDir: copy.chatDir })
      expect(await saveSelectionImpl(REF, { agentId: "claude-code", model: "sonnet", level: "ask" }, "chat", { dataDir: copy.chatDir, agents: async () => [{ id: "acme" }] })).toEqual({ ok: true })
      const started = await startChat({ companyId: "acme", chatId: CHAT, turnId: id(7), text: "Anything else?" }, copy.deps())
      if (!started.ok) throw new Error(started.message)
      await until(() => copy.spawns.length === 1 && copy.spawns[0].child.written.length > 0)
      expect(copy.spawns[0].args[copy.spawns[0].args.indexOf("--model") + 1]).toBe("sonnet")
      expect(promptOf(copy.spawns[0])).toContain(expectedBlock(turnsNow))
      for (const line of claudeLines("No.")) copy.spawns[0].child.out(line)
      copy.spawns[0].child.close(0)
      expect(await started.done).toMatchObject({ status: "finished", model: "sonnet" })
    } finally {
      await rm(copy.base, { recursive: true, force: true })
    }
  })

  it("a compacted chat: the summary and only what came after it, the same after a restart", async () => {
    const turns: ChatTurn[] = [
      user(1, "EARLY-MARKER question", "2026-12-10T08:00:00Z"),
      reply(2, 1, "finished", "EARLY-MARKER answer", "2026-12-10T08:00:05Z"),
      user(3, "Summarize earlier messages.", "2026-12-10T08:10:00Z", { request: "compact" }),
      reply(4, 3, "finished", "We talked about wedding cakes.", "2026-12-10T08:10:09Z"),
      user(5, "LATE-MARKER question", "2026-12-10T08:20:00Z"),
      reply(6, 5, "finished", "LATE-MARKER answer", "2026-12-10T08:20:05Z"),
    ]
    for (const t of turns) await appendTurn(REF, t, convo())
    const s = await exchange(h.deps(), id(7), "Next?", "Sure.")
    const prompt = promptOf(s)
    expect(prompt).toContain(expectedBlock(turns))
    expect(prompt).toContain("We talked about wedding cakes.")
    expect(prompt).toContain("LATE-MARKER question")
    expect(prompt).not.toContain("EARLY-MARKER")
  })
})

describe("AC6: nothing saved is unreachable", () => {
  it("301 records: the page's read is 200, the whole read is 301, and the page knows to offer the rest", async () => {
    for (let i = 1; i <= 301; i++) await appendTurn(REF, user(i, `message ${i}`, `2026-12-10T09:${String(i % 60).padStart(2, "0")}:00Z`), convo())
    expect(await readRecentTurns(REF, {}, convo())).toHaveLength(200)
    const all = await readRecentTurns(REF, READ_ALL, convo())
    expect(all).toHaveLength(301)
    expect(all[0].text).toBe("message 1")
    expect((await chatFilesView(REF, 200, false, { dataDir: h.chatDir })).earlier).toBe(true)
    expect((await chatFilesView(REF, 301, true, { dataDir: h.chatDir })).earlier).toBe(false)
    expect((await chatFilesView(REF, 12, false, { dataDir: h.chatDir })).earlier).toBe(false)
  })

  it("Try again finds its message even past the newest 200 records (no second copy)", async () => {
    for (let i = 1; i <= 210; i++) await appendTurn(REF, user(i, `message ${i}`, "2026-12-10T09:00:00Z"), convo())
    await exchange(h.deps(), id(1), "message 1", "Answered at last.")
    const all = await readRecentTurns(REF, READ_ALL, convo())
    expect(all.filter((t) => t.role === "user" && t.id === id(1))).toHaveLength(1)
  })
})
