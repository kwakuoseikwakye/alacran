import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdtemp, readdir, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { acquireLock, releaseLock } from "@/lib/file-lock"
import { appendTurn, chatLockFile, chatMetaFile, chatMetaLockFile, type ChatRef } from "./conversation"
import type { ChatTurn } from "./thread"
import { readMeta, takeReactedSince, toggleReaction, togglePin } from "./meta"

const REF: ChatRef = { companyId: "acme", chatId: "11111111-2222-4333-8444-555555555555" }
const U1 = "00000001-2222-4333-8444-555555555555"
const A1 = "0000000a-2222-4333-8444-555555555555"
const A2 = "0000000b-2222-4333-8444-555555555555"
const C0 = `${A1}#0`
const C1 = `${A1}#1`
let dataDir: string
let deps: { dataDir: string }

const user: ChatTurn = { v: 1, id: U1, role: "user", text: "q", at: "2026-12-11T00:00:00Z" }
const ans = (id: string, text: string, breaks?: number[]): ChatTurn =>
  ({ v: 1, id, role: "assistant", replyTo: U1, status: "finished", text, breaks, sources: [], cards: [], executorId: "claude-code", at: "2026-12-11T00:00:01Z" })

beforeEach(async () => {
  dataDir = await mkdtemp(path.join(os.tmpdir(), "alacran-meta-"))
  deps = { dataDir }
  await appendTurn(REF, user, deps)
  await appendTurn(REF, ans(A1, "one\n\ntwo", [5]), deps)
})
afterEach(() => rm(dataDir, { recursive: true, force: true }))

describe("chat meta", () => {
  it("toggleReaction adds, then removes; reactedSince follows", async () => {
    let r = await toggleReaction(REF, C0, "👍", deps)
    expect(r.ok).toBe(true)
    expect(r.meta!.reactions[C0]).toEqual(["👍"])
    expect(r.meta!.reactedSince).toHaveLength(1)
    r = await toggleReaction(REF, C0, "👍", deps)
    expect(r.meta!.reactions[C0]).toBeUndefined()
    expect(r.meta!.reactedSince).toHaveLength(0)
    expect((await togglePin(REF, C1, deps)).meta!.pins).toEqual([C1])
    expect((await togglePin(REF, C1, deps)).meta!.pins).toEqual([])
  })

  it("refuses unknown emoji, malformed ids and cards not in the chat", async () => {
    expect((await toggleReaction(REF, C0, "💩", deps)).ok).toBe(false)
    expect((await toggleReaction(REF, "nope", "👍", deps)).ok).toBe(false)
    expect((await toggleReaction(REF, `${A1}#2`, "👍", deps)).ok).toBe(false)
    expect((await toggleReaction(REF, `${A2}#0`, "👍", deps)).ok).toBe(false)
  })

  it("succeeds while the chat lock is held", async () => {
    expect(await acquireLock(chatLockFile(REF, deps))).toBe(true)
    expect((await toggleReaction(REF, C0, "🎉", deps)).ok).toBe(true)
    await releaseLock(chatLockFile(REF, deps))
  })

  it("two marks at once both land", async () => {
    await Promise.all([toggleReaction(REF, C0, "👍", deps), toggleReaction(REF, C1, "❤️", deps)])
    const m = await readMeta(REF, deps)
    expect(Object.keys(m.reactions).sort()).toEqual([C0, C1])
  })

  it("retries the meta lock briefly, then refuses with a sentence", async () => {
    await acquireLock(chatMetaLockFile(REF, deps))
    const t = Date.now()
    const r = await toggleReaction(REF, C0, "👍", deps)
    expect(r.ok).toBe(false)
    expect(r.message).toBeTruthy()
    expect(Date.now() - t).toBeLessThan(1500)
    await releaseLock(chatMetaLockFile(REF, deps))
  })

  it("the write is atomic: a failed rename leaves no partial file", async () => {
    const r = await toggleReaction(REF, C0, "👍", { ...deps, rename: async () => { throw new Error("boom") } })
    expect(r.ok).toBe(false)
    expect((await readdir(path.dirname(chatMetaFile(REF, deps)))).filter((n) => n.includes(".meta"))).toEqual([])
  })

  it("takeReactedSince returns the entries still on and clears them", async () => {
    await toggleReaction(REF, C0, "👍", deps)
    await toggleReaction(REF, C1, "🙏", deps)
    await toggleReaction(REF, C1, "🙏", deps)
    expect(await takeReactedSince(REF, deps)).toEqual([{ cardId: C0, emoji: "👍" }])
    expect(await takeReactedSince(REF, deps)).toEqual([])
    expect((await readMeta(REF, deps)).reactions[C0]).toEqual(["👍"])
  })

  it("marks on a replaced answer are dropped on the next write", async () => {
    await toggleReaction(REF, C0, "👍", deps)
    await togglePin(REF, C0, deps)
    await appendTurn(REF, ans(A2, "fresh"), deps)
    const r = await toggleReaction(REF, `${A2}#0`, "👀", deps)
    expect(r.meta!.reactions).toEqual({ [`${A2}#0`]: ["👀"] })
    expect(r.meta!.pins).toEqual([])
    expect(r.meta!.reactedSince.map((e) => e.cardId)).toEqual([`${A2}#0`])
  })
})

describe("chat meta title", () => {
  it("a reaction toggle keeps a stored title", async () => {
    const { writeMeta } = await import("./meta")
    await writeMeta(REF, { v: 1, title: "Kept", reactions: {}, pins: [], reactedSince: [] }, deps)
    await toggleReaction(REF, C0, "👍", deps)
    expect((await readMeta(REF, deps)).title).toBe("Kept")
  })
})
