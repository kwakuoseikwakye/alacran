import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { migrateLegacyChatsOnce } from "./chats"
import { cancelChatSend, listQueuedSends } from "@/lib/chat/send-later"

const ID1 = "11111111-1111-4111-8111-111111111111"
const ID2 = "22222222-2222-4222-8222-222222222222"
let dir: string
let marker: string
const old = (...p: string[]) => path.join(dir, "chat", ...p)
const mk = (ids: string[]) => {
  let i = 0
  return () => ids[i++]
}
const entry = (companyId: string, turnId: string) => ({ companyId, turnId, sendAt: "2026-11-09T10:00:00Z", label: "10:00", queuedAt: "2026-11-08T10:00:00Z" })

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "mig-chats-"))
  marker = path.join(dir, "migration-chats-1.0.json")
  await mkdir(old("acme", "kiro", ".kiro"), { recursive: true })
  await writeFile(old("acme", "conversation.jsonl"), '{"a":1}\n{"b":2}\n')
  await mkdir(old("beta"), { recursive: true })
  await writeFile(old("beta", "conversation.jsonl"), '{"c":3}\n')
  await mkdir(old("bad id"), { recursive: true })
  await writeFile(old("bad id", "conversation.jsonl"), "x\n")
  await writeFile(old("send-later.json"), JSON.stringify({ v: 1, entries: [entry("acme", "t1"), entry("nobody", "t2")] }))
})
afterEach(() => rm(dir, { recursive: true, force: true }))

describe("migrateLegacyChatsOnce", () => {
  it("copies each conversation into the Assistant bot as mode 0600, skipping non-company folders", async () => {
    const r = await migrateLegacyChatsOnce({ dataDir: dir, markerPath: marker, newId: mk([ID1, ID2]) })
    expect(r?.copied.sort()).toEqual(["acme", "beta"])
    const f = path.join(dir, "chats", "acme", "assistant", `${ID1}.jsonl`)
    expect(await readFile(f, "utf-8")).toBe('{"a":1}\n{"b":2}\n')
    expect((await stat(f)).mode & 0o777).toBe(0o600)
    expect(await readdir(path.join(dir, "chats", "bad id")).catch(() => null)).toBeNull()
  })

  it("carries queued sends over, leaves old files intact, and a second run returns null", async () => {
    await migrateLegacyChatsOnce({ dataDir: dir, markerPath: marker, newId: mk([ID1, ID2]) })
    const q = await listQueuedSends({ companyId: "acme", botSlug: "assistant", chatId: ID1 }, { dataDir: path.join(dir, "chats") })
    expect(q.map((e) => e.turnId)).toEqual(["t1"])
    const all = JSON.parse(await readFile(path.join(dir, "chats", "send-later.json"), "utf-8")).entries
    expect(all.map((e: { turnId: string }) => e.turnId)).toEqual(["t1"]) // "nobody" has no conversation
    expect(await readFile(old("acme", "conversation.jsonl"), "utf-8")).toBe('{"a":1}\n{"b":2}\n')
    expect(JSON.parse(await readFile(old("send-later.json"), "utf-8")).entries).toHaveLength(2)
    expect(await migrateLegacyChatsOnce({ dataDir: dir, markerPath: marker })).toBeNull()
  })

  it("a permanently failing company still lets the others' queued sends through, without duplicating on rerun", async () => {
    const bad = async (a: string, b: string, m?: number) => {
      if (a.includes("beta")) throw new Error("disk")
      return copyFile(a, b, m)
    }
    const run = () => migrateLegacyChatsOnce({ dataDir: dir, markerPath: marker, newId: mk([ID1, ID2, ID1, ID2]), copy: bad })
    expect(await run()).toBeNull()
    expect(await run()).toBeNull()
    await expect(stat(marker)).rejects.toThrow()
    const all = JSON.parse(await readFile(path.join(dir, "chats", "send-later.json"), "utf-8")).entries
    expect(all.map((e: { turnId: string }) => e.turnId)).toEqual(["t1"])
  })

  it("a garbage progress file does not cause a second copy", async () => {
    await migrateLegacyChatsOnce({ dataDir: dir, markerPath: marker, newId: mk([ID1, ID2]), copy: async (a, b, m) => { if (a.includes("beta")) throw new Error("x"); return copyFile(a, b, m) } })
    await writeFile(`${marker}.progress`, "{not json")
    await migrateLegacyChatsOnce({ dataDir: dir, markerPath: marker, newId: mk(["33333333-3333-4333-8333-333333333333", "44444444-4444-4444-8444-444444444444"]) })
    expect(await readdir(path.join(dir, "chats", "acme", "assistant"))).toEqual([`${ID1}.jsonl`])
  })

  it("an already-queued turn is not queued twice", async () => {
    await mkdir(path.join(dir, "chats"), { recursive: true })
    await writeFile(path.join(dir, "chats", "send-later.json"), JSON.stringify({ v: 1, entries: [{ ...entry("acme", "t1"), botSlug: "assistant", chatId: ID1 }] }))
    await migrateLegacyChatsOnce({ dataDir: dir, markerPath: marker, newId: mk([ID1, ID2]) })
    const all = JSON.parse(await readFile(path.join(dir, "chats", "send-later.json"), "utf-8")).entries
    expect(all).toHaveLength(1)
  })

  it("a failed company leaves no marker and the retry does not duplicate", async () => {
    let n = 0
    const flaky = async (a: string, b: string, m?: number) => {
      if (a.includes("beta") && n++ === 0) throw new Error("disk")
      return copyFile(a, b, m)
    }
    const r1 = await migrateLegacyChatsOnce({ dataDir: dir, markerPath: marker, newId: mk([ID1, ID2]), copy: flaky })
    expect(r1).toBeNull()
    await expect(stat(marker)).rejects.toThrow()
    const r2 = await migrateLegacyChatsOnce({ dataDir: dir, markerPath: marker, newId: mk(["33333333-3333-4333-8333-333333333333", "44444444-4444-4444-8444-444444444444"]), copy: flaky })
    expect(r2?.copied.sort()).toEqual(["acme", "beta"])
    expect(await readdir(path.join(dir, "chats", "acme", "assistant"))).toEqual([`${ID1}.jsonl`])
    expect(await readdir(path.join(dir, "chats", "beta", "assistant"))).toHaveLength(1)
    const q = await listQueuedSends({ companyId: "acme", botSlug: "assistant", chatId: ID1 }, { dataDir: path.join(dir, "chats") })
    expect(q).toHaveLength(1)
  })

  it("never brings back a send the user cancelled while a company keeps failing", async () => {
    const bad = async (a: string, b: string, m?: number) => {
      if (a.includes("beta")) throw new Error("disk")
      return copyFile(a, b, m)
    }
    const deps = { dataDir: dir, markerPath: marker, newId: mk([ID1, ID2, ID1, ID2]), copy: bad }
    await migrateLegacyChatsOnce(deps)
    const ref = { companyId: "acme", botSlug: "assistant", chatId: ID1 }
    await cancelChatSend(ref, "t1", { dataDir: path.join(dir, "chats") })
    await migrateLegacyChatsOnce(deps)
    expect(await listQueuedSends(ref, { dataDir: path.join(dir, "chats") })).toEqual([])
  })

  it("records a carried-over send only after it lands: a failed merge is retried next run", async () => {
    const bad = async (a: string, b: string, m?: number) => {
      if (a.includes("beta")) throw new Error("disk")
      return copyFile(a, b, m)
    }
    const deps = { dataDir: dir, markerPath: marker, newId: mk([ID1, ID2, ID1, ID2]), copy: bad }
    await migrateLegacyChatsOnce({ ...deps, merge: async () => false })
    expect(JSON.parse(await readFile(`${marker}.progress`, "utf-8")).merged).toEqual([])
    await migrateLegacyChatsOnce(deps)
    const q = await listQueuedSends({ companyId: "acme", botSlug: "assistant", chatId: ID1 }, { dataDir: path.join(dir, "chats") })
    expect(q.map((e) => e.turnId)).toEqual(["t1"])
  })
})
