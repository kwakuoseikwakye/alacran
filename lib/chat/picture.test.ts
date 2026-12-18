import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { handlePicture, readCompanyPicture } from "./picture"

let tmp: string
let root: string
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47])

beforeEach(async () => {
  tmp = await mkdtemp(path.join(os.tmpdir(), "picture-"))
  root = path.join(tmp, "co")
  await mkdir(path.join(root, "state/uploads"), { recursive: true })
  await mkdir(path.join(root, "secrets"), { recursive: true })
  await mkdir(path.join(root, ".git"), { recursive: true })
  await writeFile(path.join(root, "state/uploads/a.png"), PNG)
  await writeFile(path.join(root, "secrets/key.png"), PNG)
  await writeFile(path.join(root, ".git/x.png"), PNG)
  await writeFile(path.join(root, "state/uploads/page.svg"), "<svg/>")
  await writeFile(path.join(tmp, "outside.png"), PNG)
  await symlink(path.join(tmp, "outside.png"), path.join(root, "state/uploads/link.png"))
})
afterEach(async () => {
  await rm(tmp, { recursive: true, force: true })
})

describe("readCompanyPicture", () => {
  it("reads a picture inside the company, with its type", async () => {
    const r = await readCompanyPicture(root, "state/uploads/a.png")
    expect(r).toEqual({ ok: true, bytes: PNG, type: "image/png" })
  })

  it("refuses anything that leaves the company or isn't a plain picture", async () => {
    for (const rel of [
      "../outside.png",
      "state/../../outside.png",
      path.join(tmp, "outside.png"),
      "state/uploads/link.png",
      "secrets/key.png",
      ".git/x.png",
      "state/uploads/page.svg",
      "state/uploads/missing.png",
      "state/uploads",
      "",
    ]) {
      expect((await readCompanyPicture(root, rel)).ok, rel).toBe(false)
    }
  })
})

describe("handlePicture", () => {
  const agents = async () => [{ id: "co", rootPath: root }]
  const get = (q: string, headers: Record<string, string> = {}) =>
    new Request(`http://127.0.0.1:3000/api/chat/co/picture?path=${encodeURIComponent(q)}`, { headers })

  it("answers with the picture, embeddable by this app only", async () => {
    const res = await handlePicture(get("state/uploads/a.png", { "sec-fetch-site": "same-origin" }), "co", agents)
    expect(res.status).toBe(200)
    expect(res.headers.get("content-type")).toBe("image/png")
    expect(res.headers.get("cross-origin-resource-policy")).toBe("same-origin")
    expect(res.headers.get("x-content-type-options")).toBe("nosniff")
  })

  it("refuses a request another site made", async () => {
    for (const site of ["cross-site", "same-site"]) {
      expect((await handlePicture(get("state/uploads/a.png", { "sec-fetch-site": site }), "co", agents)).status).toBe(403)
    }
  })

  it("is a 404 for an unknown company or a refused path", async () => {
    expect((await handlePicture(get("state/uploads/a.png"), "nope", agents)).status).toBe(404)
    expect((await handlePicture(get("secrets/key.png"), "co", agents)).status).toBe(404)
  })
})
