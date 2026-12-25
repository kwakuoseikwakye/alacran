import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { mkdtemp, readFile, rm, stat, writeFile, mkdir } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { checkScriptKey, refreshScriptAccess, scriptAccessOn, setScriptAccessImpl, type AccessDeps } from "./access"
import { SCRIPT_COMMAND } from "./command"

let dir: string
let deps: AccessDeps
const keyFile = () => path.join(dir, "data", "script-key.json")
const launcher = () => path.join(dir, "bin", SCRIPT_COMMAND)
const saved = async () => JSON.parse(await readFile(keyFile(), "utf-8")) as { url: string; key: string }

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "alacran-script-"))
  deps = { file: keyFile(), port: "4319", launcher: { binDir: path.join(dir, "bin"), node: "/opt/node", script: "/app/templates/tools/chat-cli.mjs" } }
})
afterEach(() => rm(dir, { recursive: true, force: true }))

describe("script access", () => {
  it("is off until it is turned on, and a launch while it is off writes nothing", async () => {
    expect(await scriptAccessOn(deps)).toBe(false)
    await refreshScriptAccess(deps)
    expect(await stat(keyFile()).catch(() => null)).toBeNull()
    expect(await stat(launcher()).catch(() => null)).toBeNull()
    expect(await checkScriptKey("Bearer anything", deps)).toBe(false)
  })

  it("on: an owner-only key file with this app's own address, and a command that points at it", async () => {
    expect(await setScriptAccessImpl(true, deps)).toEqual({ ok: true })
    expect(await scriptAccessOn(deps)).toBe(true)
    expect((await stat(keyFile())).mode & 0o777).toBe(0o600)
    const { url, key } = await saved()
    expect(url).toBe("http://127.0.0.1:4319/api/script")
    expect(key).toMatch(/^[A-Za-z0-9_-]{43}$/)
    const text = await readFile(launcher(), "utf-8")
    expect((await stat(launcher())).mode & 0o111).toBe(0o111)
    expect(text).toContain(`export ALACRAN_SCRIPT_KEY_FILE='${keyFile()}'\nexec "/opt/node" "/app/templates/tools/chat-cli.mjs" "$@"`)
    expect(text).not.toContain(key)
  })

  it("accepts only its own key, as a bearer pass", async () => {
    await setScriptAccessImpl(true, deps)
    const { key } = await saved()
    expect(await checkScriptKey(`Bearer ${key}`, deps)).toBe(true)
    for (const wrong of [null, "", key, `Basic ${key}`, `Bearer ${key}x`, `Bearer ${key.slice(0, -1)}`, "Bearer "]) expect(await checkScriptKey(wrong, deps), String(wrong)).toBe(false)
  })

  it("each launch makes a new key and follows a new address, so an old key stops working", async () => {
    await setScriptAccessImpl(true, deps)
    const before = await saved()
    await refreshScriptAccess({ ...deps, port: "5000" })
    const after = await saved()
    expect(after.url).toBe("http://127.0.0.1:5000/api/script")
    expect(after.key).not.toBe(before.key)
    expect(await checkScriptKey(`Bearer ${before.key}`, deps)).toBe(false)
  })

  it("off: the key and our command are gone, and the old key is refused", async () => {
    await setScriptAccessImpl(true, deps)
    const { key } = await saved()
    expect(await setScriptAccessImpl(false, deps)).toEqual({ ok: true })
    expect(await scriptAccessOn(deps)).toBe(false)
    expect(await stat(launcher()).catch(() => null)).toBeNull()
    expect(await checkScriptKey(`Bearer ${key}`, deps)).toBe(false)
    expect(await setScriptAccessImpl(false, deps)).toEqual({ ok: true })
  })

  it("never replaces or removes somebody else's program of that name, and stays off", async () => {
    await mkdir(path.dirname(launcher()), { recursive: true })
    await writeFile(launcher(), "#!/bin/sh\necho mine\n")
    const res = await setScriptAccessImpl(true, deps)
    expect(res).toEqual({ ok: false, message: expect.stringContaining(SCRIPT_COMMAND) })
    expect(await scriptAccessOn(deps)).toBe(false)
    await setScriptAccessImpl(false, deps)
    expect(await readFile(launcher(), "utf-8")).toBe("#!/bin/sh\necho mine\n")
  })

  it("won't turn on when it can't tell its own address", async () => {
    expect((await setScriptAccessImpl(true, { ...deps, port: "" })).ok).toBe(false)
    expect(await scriptAccessOn(deps)).toBe(false)
  })

  it("a damaged key file counts as off", async () => {
    await mkdir(path.dirname(keyFile()), { recursive: true })
    for (const text of ["nope", "{}", '{"v":1,"url":"x","key":""}']) {
      await writeFile(keyFile(), text)
      expect(await scriptAccessOn(deps), text).toBe(false)
      expect(await checkScriptKey("Bearer ", deps), text).toBe(false)
    }
  })
})
