import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { migrateLegacyChatsOnce } from "./chats"
import { listQueuedSends } from "@/lib/chat/send-later"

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
  it("copies conversations and queue, leaves old files, runs once", async () => {
    const r = await migrateLegacyChatsOnce({ dataDir: dir, markerPath: marker, newId: mk([ID1, ID2]) })
    expect(r?.copied.sort()).toEqual(["acme", "beta"])
    const f = path.join(dir, "chats", "acme", "assistant", `${ID1}.jsonl`)
    expect(await readFile(f, "utf-8")).toBe('{"a":1}\n{"b":2}\n')
    expect((await stat(f)).mode & 0o777).toBe(0o600)
    expect(await readdir(path.join(dir, "chats", "bad id")).catch(() => null)).toBeNull()
    const q = await listQueuedSends({ companyId: "acme", botSlug: "assistant", chatId: ID1 }, { dataDir: path.join(dir, "chats") })
    expect(q.map((e) => e.turnId)).toEqual(["t1"])
    expect(await readFile(old("acme", "conversation.jsonl"), "utf-8")).toBe('{"a":1}\n{"b":2}\n')
    expect(JSON.parse(await readFile(old("send-later.json"), "utf-8")).entries).toHaveLength(2)
    expect(await migrateLegacyChatsOnce({ dataDir: dir, markerPath: marker })).toBeNull()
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
})
