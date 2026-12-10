import { mkdtemp, readFile, readdir, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { beforeEach, describe, expect, it } from "vitest"
import { GUARD_SOURCE, canonicalJson, writeActionGuard } from "./action-guard"

type Guard = (statePath: string, inputText: string) => { code: number; message: string }
let dir: string
let guard: Guard
let state: string
const call = (tool_name: string, tool_input: unknown) => JSON.stringify({ hook_event_name: "PreToolUse", tool_name, tool_input, tool_use_id: "x" })

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "guard-"))
  // The exact source the hook runs, imported rather than spawned.
  const script = path.join(dir, `g${Math.random().toString(36).slice(2)}.mjs`)
  await writeFile(script, GUARD_SOURCE)
  guard = (await import(/* @vite-ignore */ pathToFileURL(script).href)).guard
  state = path.join(dir, "s.json")
  await writeFile(state, JSON.stringify({ tool: "mcp__figma__post_comment", arguments: { text: "hi", n: { a: 1, b: [1, 2] } } }))
})

describe("tool action guard hook", () => {
  it("allows the exact call, in any key order", () => {
    expect(guard(state, call("mcp__figma__post_comment", { n: { b: [1, 2], a: 1 }, text: "hi" }))).toEqual({ code: 0, message: "" })
  })
  it("blocks other arguments, another tool, or a missing input, with exit 2", () => {
    for (const [name, input] of [
      ["mcp__figma__post_comment", { text: "bye", n: { a: 1, b: [1, 2] } }],
      ["mcp__figma__post_comment", { text: "hi", n: { a: 1, b: [2, 1] } }],
      ["mcp__figma__post_comment", { text: "hi" }],
      ["mcp__figma__delete_file", { text: "hi", n: { a: 1, b: [1, 2] } }],
      ["mcp__figma__post_comment", undefined],
    ] as const) {
      const r = guard(state, call(name, input))
      expect(r.code).toBe(2)
      expect(r.message).toMatch(/^Blocked/)
    }
  })
  it("blocks a second call even when it is exact, and a mismatch does not use up the one", () => {
    const exact = call("mcp__figma__post_comment", { text: "hi", n: { a: 1, b: [1, 2] } })
    expect(guard(state, call("mcp__figma__post_comment", { text: "nope" })).code).toBe(2)
    expect(guard(state, exact).code).toBe(0)
    expect(guard(state, exact)).toMatchObject({ code: 2, message: expect.stringMatching(/already made once/) })
  })
  it("blocks when the input or the state can't be read", () => {
    expect(guard(state, "not json").code).toBe(2)
    expect(guard(path.join(dir, "missing.json"), call("mcp__figma__post_comment", {})).code).toBe(2)
  })
})

describe("writeActionGuard", () => {
  it("writes 0600 files, a block-on-failure exec-form hook on bundled node, and cleans everything up", async () => {
    const g = await writeActionGuard(path.join(dir, "rt"), "mcp__figma__post_comment", { text: "hi" }, "/opt/node")
    const settings = JSON.parse(await readFile(g.settingsPath, "utf-8"))
    const hook = settings.hooks.PreToolUse[0].hooks[0]
    expect(settings.hooks.PreToolUse[0].matcher).toBe("*")
    expect(hook).toMatchObject({ type: "command", command: "/opt/node", onFailure: "block" })
    expect(await readFile(hook.args[0], "utf-8")).toBe(GUARD_SOURCE)
    expect(JSON.parse(await readFile(hook.args[1], "utf-8"))).toEqual({ tool: "mcp__figma__post_comment", arguments: { text: "hi" } })
    for (const f of await readdir(path.join(dir, "rt"))) expect((await stat(path.join(dir, "rt", f))).mode & 0o777).toBe(0o600)
    await writeFile(`${hook.args[1]}.used`, "")
    await g.cleanup()
    await g.cleanup()
    expect(await readdir(path.join(dir, "rt"))).toEqual([])
  })
  it("canonicalJson ignores key order only", () => {
    expect(canonicalJson({ b: 1, a: [{ d: 1, c: 2 }] })).toBe(canonicalJson({ a: [{ c: 2, d: 1 }], b: 1 }))
    expect(canonicalJson({ a: [1, 2] })).not.toBe(canonicalJson({ a: [2, 1] }))
  })
})
