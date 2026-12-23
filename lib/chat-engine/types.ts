/**
 * The chat engine's vocabulary: one event stream for every agent, the steps and
 * permission requests drawn from it, and the levels that decide who answers a
 * request. Pure types, constants and two small helpers, so the page and the server share them (nothing here may
 * import a Node module: the chat page bundles it).
 */
export type Level = "ask" | "auto-edits" | "approve-for-me" | "full-access"

export const LEVELS: readonly Level[] = ["ask", "auto-edits", "approve-for-me", "full-access"]

/** A chat's level until someone picks one, where the agent offers it (else Ask). */
export const DEFAULT_LEVEL: Level = "full-access"

/** What a chat runs at when nobody chose: the default, else Auto, else Ask, whichever its agent offers first. */
export const defaultLevelFor = (offered: readonly Level[]): Level => ([DEFAULT_LEVEL, "auto-edits"] as const).find((l) => offered.includes(l)) ?? "ask"

/** The levels at which nobody is asked to look: a finished job, or a team run, may save itself. */
export const isAutonomous = (level: Level): boolean => level === "auto-edits" || level === "full-access"

export const LEVEL_LABEL: Record<Level, string> = {
  ask: "Ask",
  "auto-edits": "Auto",
  "approve-for-me": "Approve for me",
  "full-access": "Full access",
}

export type StepKind = "read" | "search" | "edit" | "create" | "delete" | "move" | "command" | "fetch" | "tool" | "agent" | "skill" | "plan" | "other"

export type Step = {
  id: string
  kind: StepKind
  /** A plain verb phrase the app builds from the tool's input, never from the agent's prose. */
  title: string
  /** Present tense for the live line, no trailing ellipsis. Absent on steps saved before it existed: read it with doingOf. */
  doing?: string
  target?: string
  /** The id of the subagent step this one ran inside (set by the driver). */
  parent?: string
  status: "running" | "done" | "failed" | "denied"
  /** Each side of a diff and an output are capped (steps.ts capDetail). `diff` is DiffView's two texts. */
  detail?: { diff?: { before: string; after: string }; output?: string }
  /** The step's result named a folder of outside text (a search across the company): the session is tainted. */
  outside?: true
  startedAt: string
  endedAt?: string
}

export type PermissionRequest = {
  requestId: string
  stepId: string
  kind: StepKind
  toolName: string
  verb: string
  target: string
  /** As the agent sent them (absolute, or relative to the session's folder). */
  paths: string[]
  /** A command's full text, uncapped (the step's `target` is a shortened one-line copy). */
  command?: string
}

export type EngineEvent =
  | { type: "text"; delta: string }
  | { type: "step"; step: Step }
  /** A tool step ran between two runs of text: the answer so far is one card and what follows is the next. */
  | { type: "break" }
  /** The agent started a thinking block. */
  | { type: "thinking" }
  | { type: "permission"; request: PermissionRequest }
  /** `errorCode` is the spawn error's code (ENOENT: the agent isn't installed). `exited`: the process is gone, so the session is too. */
  | { type: "done"; stop: "finished" | "stopped" | "failed"; error?: string; errorCode?: string; usage?: unknown; exited?: true }

export type Selection = { agentId: string; model: string; effort?: string; level: Level }

export type Seed = { system: string; firstMessage: string; tainted: boolean }

export type DriverStart = {
  system: string
  selection: Selection
  cwd: string
  /** chatKeyPaths' prefixes: never readable by a file tool. */
  keyPaths: string[]
  /** The session's connected read tools, when it has any. */
  mcp?: { configPath: string; tools: string[] }
  /** Whether the chosen model takes a separate effort (the catalog's `efforts` is non-empty). */
  supportsEffort?: boolean
  /** A one-off run with no tools at all (Summarize earlier messages). */
  noTools?: boolean
  /** Nobody is watching (routines, Send later): the locked-down argv, not the person's whole setup. */
  unattended?: boolean
  /** A team planner or checker turn: file-changing tools are refused in argv too. */
  readOnly?: true
}

export interface Driver {
  start(input: DriverStart): Promise<void>
  send(text: string): void
  answer(requestId: string, allow: boolean, message?: string): void
  stop(): void
  close(): void
  onEvent(listener: (e: EngineEvent) => void): void
}

export type GateRow = "money" | "contracts" | "irreversible" | "publication" | "credentials"

/** What an engine driver spawns: stdin is a pipe, because every message and every answer goes in as one JSON line. */
type Readable = { on: (event: "data", listener: (chunk: Buffer | string) => void) => unknown } | null
export type EngineChild = {
  stdin: { write: (chunk: string) => unknown; end: () => unknown; on?: (event: "error", listener: (err: Error) => void) => unknown } | null
  stdout: Readable
  stderr: Readable
  on(event: "close", listener: (code: number | null) => void): unknown
  on(event: "error", listener: (err: NodeJS.ErrnoException) => void): unknown
  kill: (signal?: NodeJS.Signals) => boolean
}
export type EngineSpawnFn = (command: string, args: string[], options: { cwd: string; stdio: ["pipe", "pipe", "pipe"] }) => EngineChild

export const STEP_DETAIL_MAX = 20_000

/** A detail (a command's output, one side of a diff) bounded, so a huge one can't freeze the page or bloat the chat file. */
export function capDetail(text: string, max = STEP_DETAIL_MAX): string {
  if (text.length <= max) return text
  return `${text.slice(0, max)}\n… (${(text.length - max).toLocaleString("en-US")} more characters)`
}

/** The verb a permission card uses for a step kind. */
const VERB: Record<StepKind, string> = {
  command: "run",
  edit: "edit",
  create: "create",
  delete: "delete",
  move: "move",
  tool: "use",
  agent: "run a subagent",
  skill: "use a skill",
  plan: "plan",
  fetch: "fetch",
  read: "read",
  search: "search",
  other: "do",
}
export const permissionVerb = (kind: StepKind): string => VERB[kind]

/** The company memory: never changed without a card, at every level. Here so the chat page can name it. */
export const MEMORY_DIR = "definitions/"
