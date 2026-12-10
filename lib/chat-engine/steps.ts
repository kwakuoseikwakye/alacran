import path from "node:path"
import type { Step, StepKind } from "./types"

/**
 * Plain step lines from an agent's tool calls: "Read company.yaml", "Edited
 * notes/plan.md", "Ran git status". Built from the tool's input only, never from
 * the agent's prose, so a step says what was asked of the tool and nothing else.
 */
export const STEP_DETAIL_MAX = 20_000
const TITLE_MAX = 120

/** A detail (a command's output, one side of a diff) bounded, so a huge one can't freeze the page or bloat the chat file. */
export function capDetail(text: string, max = STEP_DETAIL_MAX): string {
  if (text.length <= max) return text
  return `${text.slice(0, max)}\n… (${(text.length - max).toLocaleString("en-US")} more characters)`
}

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim()
const capTitle = (s: string) => (s.length <= TITLE_MAX ? s : `${s.slice(0, TITLE_MAX - 1)}…`)
const str = (v: unknown) => (typeof v === "string" ? v : "")

/** Relative to the company when inside it, absolute (as given) otherwise. */
export function shownPath(p: string, root: string): string {
  const abs = path.resolve(root, p)
  const rel = path.relative(path.resolve(root), abs)
  return rel === "" ? "." : rel.startsWith("..") || path.isAbsolute(rel) ? p : rel
}
const shownDir = (p: string, root: string) => {
  const s = shownPath(p, root)
  return s === "." ? "" : s.endsWith("/") ? s : `${s}/`
}

/** The paths a Claude Code tool call names: what the policy checks. */
export function pathsFromClaudeInput(input: Record<string, unknown>): string[] {
  return [input.file_path, input.notebook_path, input.path].filter((p): p is string => typeof p === "string" && p !== "")
}

export function stepFromClaudeToolUse(id: string, name: string, input: Record<string, unknown>, root: string, now: string): Step {
  const file = str(input.file_path) || str(input.notebook_path)
  const step = (kind: StepKind, title: string, target?: string): Step => ({ id, kind, title: capTitle(title), ...(target ? { target } : {}), status: "running", startedAt: now })
  switch (name) {
    case "Read":
      return step("read", `Read ${shownPath(file, root)}`, shownPath(file, root))
    case "Edit":
    case "MultiEdit":
    case "NotebookEdit":
      return step("edit", `Edited ${shownPath(file, root)}`, shownPath(file, root))
    case "Write":
      return step("create", `Wrote ${shownPath(file, root)}`, shownPath(file, root))
    case "Grep": {
      const dir = input.path ? shownDir(str(input.path), root) : ""
      return step("search", `Searched "${oneLine(str(input.pattern))}"${dir ? ` in ${dir}` : ""}`, dir || undefined)
    }
    case "Glob": {
      const dir = input.path ? shownDir(str(input.path), root) : ""
      return step("search", `Listed files matching ${oneLine(str(input.pattern))}${dir ? ` in ${dir}` : ""}`, dir || undefined)
    }
    case "Bash": {
      const command = oneLine(str(input.command))
      return step("command", `Ran ${command}`, command)
    }
    case "WebFetch":
      return step("fetch", `Fetched ${oneLine(str(input.url))}`, oneLine(str(input.url)))
    case "WebSearch":
      return step("fetch", `Searched the web for "${oneLine(str(input.query))}"`)
  }
  const mcp = /^mcp__(.+?)__(.+)$/.exec(name)
  if (mcp) return step("tool", `Used ${mcp[1]}: ${mcp[2]}`)
  return step("other", name)
}

const ACP_KIND: Record<string, StepKind> = { read: "read", edit: "edit", delete: "delete", move: "move", search: "search", execute: "command", fetch: "fetch" }
const ACP_VERB: Partial<Record<StepKind, string>> = { read: "Read", edit: "Edited", delete: "Deleted", move: "Moved", search: "Searched" }

export function stepFromAcpToolCall(call: { toolCallId: string; title?: string; kind?: string; locations?: { path: string }[] }, root: string, now: string): Step {
  const kind = (call.kind && ACP_KIND[call.kind]) || "other"
  const where = call.locations?.[0]?.path
  const verb = ACP_VERB[kind]
  const title = verb && where ? `${verb} ${shownPath(where, root)}` : kind === "command" ? `Ran ${oneLine(call.title ?? "a command")}` : oneLine(call.title ?? "") || "A step"
  return { id: call.toolCallId, kind, title: capTitle(title), ...(where ? { target: shownPath(where, root) } : {}), status: "running", startedAt: now }
}

const VERB: Record<StepKind, string> = {
  command: "run",
  edit: "edit",
  create: "create",
  delete: "delete",
  move: "move",
  tool: "use",
  fetch: "fetch",
  read: "read",
  search: "search",
  other: "do",
}
export const permissionVerb = (kind: StepKind): string => VERB[kind]
