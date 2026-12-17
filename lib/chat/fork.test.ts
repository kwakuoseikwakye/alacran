import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdtemp, readdir, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { acquireLock, releaseLock } from "@/lib/file-lock"
import { appendTurn, chatLockFile, readRecentTurns, READ_ALL, type ChatRef } from "./conversation"
import { forkChatImpl, GATE_NOTE, STILL_ANSWERING_FORK } from "./fork"
import { readMeta, writeMeta } from "./meta"
import { readSelection, saveSelectionImpl } from "@/lib/chat-engine/selection"
import type { AssistantTurn, ChatCard, ChatTurn } from "./thread"

const REF: ChatRef = { companyId: "acme", chatId: "11111111-2222-4333-8444-555555555555" }
const NEW = "99999999-2222-4333-8444-555555555555"
const id = (n: number) => `0000000${n}-2222-4333-8444-555555555555`
let dataDir: string
let deps: { dataDir: string; newId: () => string; agents: () => Promise<{ id: string }[]> }

const user = (n: number, text = "q"): ChatTurn => ({ v: 1, id: id(n), role: "user", text, at: `2026-12-11T00:00:0${n}Z` })
const ans = (n: number, replyTo: number, text: string, breaks?: number[], cards: ChatCard[] = []): AssistantTurn =>
  ({ v: 1, id: id(n + 4), role: "assistant", replyTo: id(replyTo), status: "finished", text, breaks, sources: [], cards, executorId: "claude-code", at: `2026-12-11T00:00:0${n}Z` })
const note: ChatCard = { kind: "note", text: "n" }
const job = { kind: "job", proposal: {} } as unknown as ChatCard
const gate = { kind: "gate", id: "g", row: "Money", title: "t", draft: "d", next: "x", outcome: "pending" } as unknown as ChatCard
const perm = { kind: "permission", requestId: "r", stepId: "s", verb: "v", target: "t", outcome: "pending" } as unknown as ChatCard
const A1 = id(5)
const forked = () => readRecentTurns({ companyId: "acme", chatId: NEW }, READ_ALL, deps)

beforeEach(async () => {
  dataDir = await mkdtemp(path.join(os.tmpdir(), "alacran-fork-"))
  deps = { dataDir, newId: () => NEW, agents: async () => [{ id: "acme" }] }
})
afterEach(() => rm(dataDir, { recursive: true, force: true }))

async function seed(...turns: ChatTurn[]) {
  for (const t of turns) await appendTurn(REF, t, deps)
}

describe("fork", () => {
  it("carries the chat's icon, focus and standing instruction", async () => {
    await seed(user(1), ans(1, 1, "one"))
    await writeMeta(REF, { v: 1, icon: "rocket", focus: { kind: "department", id: "social" }, instruction: "Be brief.", reactions: {}, pins: [], reactedSince: [] }, deps)
    await forkChatImpl(REF.companyId, REF.chatId, `${A1}#0`, deps)
    expect(await readMeta({ companyId: "acme", chatId: NEW }, deps)).toMatchObject({ icon: "rocket", focus: { kind: "department", id: "social" }, instruction: "Be brief." })
  })

  it("keeps every turn up to the card and truncates that answer at the card", async () => {
    await seed(user(1), ans(1, 1, "one\n\ntwo\n\nthree", [5, 10]), user(2), ans(2, 2, "later"))
    const r = await forkChatImpl(REF.companyId, REF.chatId, `${A1}#1`, deps)
    expect(r).toEqual({ ok: true, chatId: NEW })
    const t = await forked()
    expect(t.map((x) => x.id)).toEqual([id(1), A1])
    const a = t[1] as AssistantTurn
    expect(a.text).toBe("one\n\ntwo")
    expect(a.breaks).toEqual([5])
  })

  it("drops a pending gate and adds a note; a pending permission expires", async () => {
    await seed(user(1), ans(1, 1, "one\n\ntwo", [5], [gate, perm]))
    await forkChatImpl(REF.companyId, REF.chatId, `${A1}#0`, deps)
    const a = (await forked())[1] as AssistantTurn
    expect(a.cards.some((c) => c.kind === "gate" && c.outcome === "pending")).toBe(false)
    expect(a.cards).toContainEqual({ kind: "note", text: GATE_NOTE })
    // True whether the cards left behind were waiting or already done.
    expect(GATE_NOTE).toBe("Approval cards stayed in the original chat.")
    expect(a.cards.find((c) => c.kind === "permission")).toMatchObject({ outcome: "expired" })
  })

  it("drops fact, job and action cards from a truncated answer; at the last card keeps them", async () => {
    await seed(user(1), ans(1, 1, "one\n\ntwo", [5], [job, note]))
    await forkChatImpl(REF.companyId, REF.chatId, `${A1}#0`, deps)
    expect(((await forked())[1] as AssistantTurn).cards).toEqual([note])
    await rm(path.join(dataDir, "acme"), { recursive: true })
    await seed(user(1), ans(1, 1, "one\n\ntwo", [5], [job, note]))
    await forkChatImpl(REF.companyId, REF.chatId, `${A1}#1`, deps)
    expect(((await forked())[1] as AssistantTurn).cards).toEqual([job, note])
  })

  it("copies marks for copied cards only and stores the title", async () => {
    await seed(user(1, "Hello"), ans(1, 1, "one\n\ntwo", [5]))
    await writeMeta(REF, { v: 1, reactions: { [`${A1}#0`]: ["👍"], [`${A1}#1`]: ["❤️"] }, pins: [`${A1}#0`, `${A1}#1`], reactedSince: [{ cardId: `${A1}#0`, emoji: "👍", at: "x" }] }, deps)
    await forkChatImpl(REF.companyId, REF.chatId, `${A1}#0`, deps)
    const m = await readMeta({ companyId: "acme", chatId: NEW }, deps)
    expect(m.reactions).toEqual({ [`${A1}#0`]: ["👍"] })
    expect(m.pins).toEqual([`${A1}#0`])
    expect(m.reactedSince).toEqual([])
    expect(m.title).toBe("Hello (fork)")
  })

  it("keeps the source chat's AI choice", async () => {
    await seed(user(1), ans(1, 1, "one"))
    expect((await saveSelectionImpl(REF, { agentId: "claude-code", model: "opus", level: "ask" }, "chat", deps)).ok).toBe(true)
    await forkChatImpl(REF.companyId, REF.chatId, `${A1}#0`, deps)
    const catalog = [{ agentId: "claude-code", label: "C", version: null, levels: ["ask" as const, "auto-edits" as const], models: [{ id: "opus", label: "O", efforts: [], suggested: true, supportsAuto: true }] }]
    expect(await readSelection({ companyId: "acme", chatId: NEW }, catalog, deps)).toMatchObject({ source: "chat", selection: { level: "ask" } })
  })

  it("is refused while the source chat is answering", async () => {
    await seed(user(1), ans(1, 1, "one"))
    expect(await acquireLock(chatLockFile(REF, deps))).toBe(true)
    const r = await forkChatImpl(REF.companyId, REF.chatId, `${A1}#0`, deps)
    expect(r).toEqual({ ok: false, message: STILL_ANSWERING_FORK })
    await releaseLock(chatLockFile(REF, deps))
  })

  it("uses the latest record of a re-appended answer", async () => {
    await seed(user(1), ans(1, 1, "old"), ans(1, 1, "new\n\nmore", [5]))
    await forkChatImpl(REF.companyId, REF.chatId, `${A1}#0`, deps)
    const t = await forked()
    expect(t).toHaveLength(2)
    expect((t[1] as AssistantTurn).text).toBe("new")
  })

  it("works in conversation order: a re-answer of an earlier message forks to just that exchange", async () => {
    await seed(user(1), ans(1, 1, "a0"), user(2), ans(2, 2, "a1"), { ...ans(3, 1, "a0 again"), id: id(9) })
    await forkChatImpl(REF.companyId, REF.chatId, `${id(9)}#0`, deps)
    expect((await forked()).map((x) => x.id)).toEqual([id(1), id(9)])
  })

  it("uses an earlier answer's settled re-append, not its stale record", async () => {
    await seed(user(1), ans(1, 1, "a0", undefined, [gate]), user(2), ans(2, 2, "a1"), ans(1, 1, "a0", undefined, [{ ...gate, outcome: "approved" } as ChatCard]))
    await forkChatImpl(REF.companyId, REF.chatId, `${id(6)}#0`, deps)
    const t = await forked()
    expect(t.map((x) => x.id)).toEqual([id(1), id(5), id(2), id(6)])
    expect((t[1] as AssistantTurn).cards).toEqual([{ ...gate, outcome: "approved" }])
  })

  it("settles approval cards in an earlier copied answer too", async () => {
    const fact = { kind: "fact", proposal: { status: "pending" } } as unknown as ChatCard
    const kept = { kind: "fact", proposal: { status: "kept" } } as unknown as ChatCard
    const action = { kind: "action", actionId: "x", summary: "s" } as ChatCard
    await seed(user(1), ans(1, 1, "a0", undefined, [gate, perm, fact, kept, action]), user(2), ans(2, 2, "a1"))
    await forkChatImpl(REF.companyId, REF.chatId, `${id(6)}#0`, deps)
    const a = (await forked())[1] as AssistantTurn
    expect(a.cards).toEqual([{ ...perm, outcome: "expired" }, kept, { kind: "note", text: GATE_NOTE }])
  })

  it("releases the source lock after a fork", async () => {
    await seed(user(1), ans(1, 1, "one"))
    await forkChatImpl(REF.companyId, REF.chatId, `${A1}#0`, deps)
    expect(await acquireLock(chatLockFile(REF, deps))).toBe(true)
    await releaseLock(chatLockFile(REF, deps))
  })

  it("leaves no half-written chat when the write fails", async () => {
    await seed(user(1), ans(1, 1, "one"))
    const r = await forkChatImpl(REF.companyId, REF.chatId, `${A1}#0`, { ...deps, rename: async () => { throw new Error("boom") } })
    expect(r.ok).toBe(false)
    expect((await readdir(path.join(dataDir, "acme", "assistant"))).filter((n) => n.startsWith("99999999"))).toEqual([])
  })
})
