import { randomUUID } from "node:crypto"
import { chmod, mkdir, rm, writeFile } from "node:fs/promises"
import path from "node:path"

/** Key-sorted JSON, so two argument objects compare by content rather than key order. */
export function canonicalJson(v: unknown): string | undefined {
  const canon = (x: unknown): unknown =>
    Array.isArray(x) ? x.map(canon) : x && typeof x === "object" ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, canon((x as Record<string, unknown>)[k])])) : x
  return JSON.stringify(canon(v))
}

/**
 * The PreToolUse hook an approved MCP call runs under. Written next to its state file for each run, so it
 * ships inside the server bundle and needs no packaging copy. Self-contained: node:fs and node:url only.
 *
 * Contract (Claude Code 2.1.321, read from the installed binary's own hook schema and descriptions):
 * stdin is JSON `{hook_event_name:"PreToolUse", tool_name, tool_input, tool_use_id, ...}`; exit 0 lets the
 * call go ahead; exit 2 blocks it and shows stderr to the model. Any OTHER exit lets the call go ahead, which
 * is why the settings entry sets `onFailure: "block"` and every path here ends in 0 or 2.
 *
 * Allows a call only if the tool name and the arguments are exactly the approved ones AND no call was allowed
 * before: `<state>.used` is created with O_EXCL, which is atomic, so two racing calls cannot both pass.
 */
export const GUARD_SOURCE = `import { closeSync, openSync, readFileSync } from "node:fs"
import { pathToFileURL } from "node:url"

const canon = (x) => Array.isArray(x) ? x.map(canon) : x && typeof x === "object" ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, canon(x[k])])) : x

export function guard(statePath, inputText) {
  let state, input
  try {
    state = JSON.parse(readFileSync(statePath, "utf8"))
    input = JSON.parse(inputText)
  } catch {
    return { code: 2, message: "Blocked: the approved call could not be checked. Stop." }
  }
  if (!input || input.tool_name !== state.tool) return { code: 2, message: "Blocked: only " + state.tool + " was approved. Do not call any other tool." }
  if (JSON.stringify(canon(input.tool_input)) !== JSON.stringify(canon(state.arguments))) {
    return { code: 2, message: "Blocked: these are not the arguments the person approved. Call it once with exactly the approved arguments, or stop." }
  }
  try {
    closeSync(openSync(statePath + ".used", "wx"))
  } catch {
    return { code: 2, message: "Blocked: the approved call was already made once. Do not call it again." }
  }
  return { code: 0, message: "" }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let text = ""
  process.stdin.setEncoding("utf8")
  process.stdin.on("data", (c) => { text += c })
  process.stdin.on("end", () => {
    let r
    try { r = guard(process.argv[2], text) } catch { r = { code: 2, message: "Blocked: the approved call could not be checked. Stop." } }
    if (r.message) process.stderr.write(r.message + "\\n")
    process.exit(r.code)
  })
}
`

export type ActionGuard = { settingsPath: string; cleanup: () => Promise<void> }

/**
 * Writes this run's guard script, its state (expected tool + arguments) and the `--settings` file that
 * registers it, all 0600 in `dir` (run-tmp, which every chat run is denied reading). `cleanup` never throws.
 * `nodePath` is the bundled node the server itself runs on.
 */
export async function writeActionGuard(dir: string, toolName: string, args: Record<string, unknown>, nodePath: string = process.execPath): Promise<ActionGuard> {
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const base = path.join(dir, `${randomUUID()}.guard`)
  const files = { script: `${base}.mjs`, state: `${base}.json`, settings: `${base}.settings.json` }
  const cleanup = async () => {
    for (const f of [files.script, files.state, `${files.state}.used`, files.settings]) await rm(f, { force: true }).catch(() => {})
  }
  const settings = {
    hooks: {
      PreToolUse: [{ matcher: "*", hooks: [{ type: "command", command: nodePath, args: [files.script, files.state], timeout: 10, onFailure: "block" }] }],
    },
  }
  try {
    for (const [file, body] of [
      [files.script, GUARD_SOURCE],
      [files.state, JSON.stringify({ tool: toolName, arguments: args })],
      [files.settings, JSON.stringify(settings)],
    ] as const) {
      await writeFile(file, body, { mode: 0o600 })
      await chmod(file, 0o600)
    }
  } catch (err) {
    await cleanup()
    throw err
  }
  return { settingsPath: files.settings, cleanup }
}
