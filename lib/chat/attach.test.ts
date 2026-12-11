import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdtemp, mkdir, readFile, rm, symlink, readdir } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { attachName, handleAttach, MAX_ATTACH_BYTES, saveAttachment } from "./attach"

let root: string
let elsewhere: string
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "attach-co-"))
  elsewhere = await mkdtemp(path.join(tmpdir(), "attach-out-"))
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
  await rm(elsewhere, { recursive: true, force: true })
})

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47])

describe("saveAttachment", () => {
  it("keeps a picture in state/uploads and never replaces one of the same name", async () => {
    expect(await saveAttachment(root, "Screenshot 2026-12-11 at 8.10.01.png", PNG)).toEqual({ ok: true, path: "state/uploads/Screenshot 2026-12-11 at 8.10.01.png" })
    expect(await saveAttachment(root, "Screenshot 2026-12-11 at 8.10.01.png", new Uint8Array([1]))).toEqual({ ok: true, path: "state/uploads/Screenshot 2026-12-11 at 8.10.01-2.png" })
    expect([...(await readFile(path.join(root, "state/uploads/Screenshot 2026-12-11 at 8.10.01.png")))]).toEqual([...PNG])
  })

  it("takes pictures, PDFs and text; refuses anything else, empty or too big", async () => {
    for (const name of ["a.jpg", "a.JPEG", "a.webp", "a.gif", "a.pdf", "a.md", "a.csv"]) expect((await saveAttachment(root, name, PNG)).ok, name).toBe(true)
    expect(await saveAttachment(root, "run.sh", PNG)).toMatchObject({ ok: false })
    expect(await saveAttachment(root, "a.png", new Uint8Array())).toMatchObject({ ok: false, message: "That file is empty" })
    expect(await saveAttachment(root, "a.png", new Uint8Array(MAX_ATTACH_BYTES + 1))).toMatchObject({ ok: false, message: "That file is over 5 MB" })
  })

  it("a name with a separator is refused, never shortened; odd characters become dashes", () => {
    for (const name of ["../a.png", "a/b.png", "a\\b.png"]) expect(attachName(name).ok, name).toBe(false)
    expect(attachName(".hidden.png")).toEqual({ ok: true, path: "hidden.png" })
    expect(attachName("pic​*?.png")).toEqual({ ok: true, path: "pic--.png" })
  })

  it("a link at state/ or state/uploads that leads out of the company: nothing is written", async () => {
    await symlink(elsewhere, path.join(root, "state"))
    expect(await saveAttachment(root, "a.png", PNG)).toMatchObject({ ok: false })
    expect(await readdir(elsewhere)).toEqual([])
    await rm(path.join(root, "state"))
    await mkdir(path.join(root, "state"))
    await symlink(elsewhere, path.join(root, "state/uploads"))
    expect(await saveAttachment(root, "a.png", PNG)).toMatchObject({ ok: false })
    expect(await readdir(elsewhere)).toEqual([])
  })
})

describe("handleAttach", () => {
  const post = (body: unknown) => new Request("http://127.0.0.1/api/chat/acme/attach", { method: "POST", body: JSON.stringify(body) })
  const agents = async () => [{ id: "acme", rootPath: root }]

  it("saves into the company the id names, never a path from the body", async () => {
    const res = await handleAttach(post({ name: "a.png", data: Buffer.from(PNG).toString("base64"), rootPath: elsewhere }), "acme", agents)
    expect(await res.json()).toEqual({ ok: true, path: "state/uploads/a.png" })
    expect(await readdir(elsewhere)).toEqual([])
  })

  it("an unknown company, a bad body or too much data is refused", async () => {
    expect((await handleAttach(post({ name: "a.png", data: "iVBO" }), "nope", agents)).status).toBe(404)
    expect((await handleAttach(post({ name: "a.png" }), "acme", agents)).status).toBe(400)
    expect((await handleAttach(post({ name: "a.png", data: "A".repeat(MAX_ATTACH_BYTES * 2) }), "acme", agents)).status).toBe(413)
  })
})
