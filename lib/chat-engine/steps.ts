import path from "node:path"
import { bashDoing, capTitle, doingOf, hostOf, oneLine } from "./doing"
import type { Step, StepKind } from "./types"

export { bashDoing, doingOf } from "./doing"

// In types.ts so the chat page can use them without this module's node:path; exported here for the server side.
export { capDetail, permissionVerb, STEP_DETAIL_MAX } from "./types"

/**
 * Plain step lines from an agent's tool calls: "Read company.yaml", "Edited
 * notes/plan.md", "Ran git status". Built from the tool's input only, never from
 * the agent's prose, so a step says what was asked of the tool and nothing else.
 */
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
  const step = (kind: StepKind, title: string, target?: string, doing?: string): Step => ({ id, kind, title: capTitle(title), ...(doing ? { doing: capTitle(doing) } : {}), ...(target ? { target } : {}), status: "running", startedAt: now })
  switch (name) {
    case "Read":
      return step("read", `Read ${shownPath(file, root)}`, shownPath(file, root), `Reading ${shownPath(file, root)}`)
    case "Edit":
    case "MultiEdit":
    case "NotebookEdit":
      return step("edit", `Edited ${shownPath(file, root)}`, shownPath(file, root), `Editing ${shownPath(file, root)}`)
    case "Write":
      return step("create", `Wrote ${shownPath(file, root)}`, shownPath(file, root), `Writing ${shownPath(file, root)}`)
    case "Grep": {
      const dir = input.path ? shownDir(str(input.path), root) : ""
      return step("search", `Searched "${oneLine(str(input.pattern))}"${dir ? ` in ${dir}` : ""}`, dir || undefined, `Searching for '${oneLine(str(input.pattern))}'`)
    }
    case "Glob": {
      const dir = input.path ? shownDir(str(input.path), root) : ""
      return step("search", `Listed files matching ${oneLine(str(input.pattern))}${dir ? ` in ${dir}` : ""}`, dir || undefined, "Looking for files")
    }
    case "Bash": {
      const command = oneLine(str(input.command))
      return step("command", `Ran ${command}`, command, bashDoing(command))
    }
    case "WebFetch":
      return step("fetch", `Fetched ${oneLine(str(input.url))}`, oneLine(str(input.url)), `Opening ${hostOf(str(input.url))}`)
    case "WebSearch":
      return step("fetch", `Searched the web for "${oneLine(str(input.query))}"`, undefined, `Searching the web for '${oneLine(str(input.query))}'`)
    case "Task":
    case "Agent": {
      const d = oneLine(str(input.description))
      return step("agent", d ? `Ran a subagent: ${d}` : "Ran a subagent", d || undefined, d ? `Running a subagent: ${d}` : "Running a subagent")
    }
    case "Skill": {
      const n = oneLine(str(input.skill) || str(input.command) || str(input.name))
      return step("skill", n ? `Used the ${n} skill` : "Used a skill", n || undefined, n ? `Using the ${n} skill` : "Using a skill")
    }
    case "TodoWrite":
      return step("plan", "Planned the steps", undefined, "Planning the steps")
  }
  const mcp = /^mcp__(.+?)__(.+)$/.exec(name)
  // The target is what a permission card names: "wants to use instagram: create_post", not "use Used instagram…".
  if (mcp) return step("tool", `Used ${mcp[1]}: ${mcp[2]}`, `${mcp[1]}: ${mcp[2]}`, `Using ${mcp[1]}`)
  return step("other", name)
}

const ACP_KIND: Record<string, StepKind> = { read: "read", edit: "edit", delete: "delete", move: "move", search: "search", execute: "command", fetch: "fetch" }
const ACP_VERB: Partial<Record<StepKind, string>> = { read: "Read", edit: "Edited", delete: "Deleted", move: "Moved", search: "Searched" }

export function stepFromAcpToolCall(call: { toolCallId: string; title?: string; kind?: string; locations?: { path: string }[] }, root: string, now: string): Step {
  const kind = (call.kind && ACP_KIND[call.kind]) || "other"
  const where = call.locations?.[0]?.path
  const verb = ACP_VERB[kind]
  const title = verb && where ? `${verb} ${shownPath(where, root)}` : kind === "command" ? `Ran ${oneLine(call.title ?? "a command")}` : oneLine(call.title ?? "") || "A step"
  const target = where ? shownPath(where, root) : kind === "command" && call.title ? oneLine(call.title) : undefined
  const step: Step = { id: call.toolCallId, kind, title: capTitle(title), ...(target ? { target } : {}), status: "running", startedAt: now }
  return { ...step, doing: doingOf(step) }
}

