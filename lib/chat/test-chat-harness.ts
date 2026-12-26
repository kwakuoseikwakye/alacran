// Test-only: fake AI children and fully injected chat-engine deps, shared by the chat tests. Every writer the
// answer path has is pointed into `base`, so no test writes real app data, and no real AI is ever spawned: the
// real Claude driver runs against a FakeChild.
import { EventEmitter } from "node:events"
import { mkdir, mkdtemp, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { readFileSync } from "node:fs"
import { catalogFromInitialize } from "@/lib/chat-engine/catalog"
import { _resetForTests, type EngineDeps } from "@/lib/chat-engine/sessions"
import type { AgentChoice } from "@/lib/chat-engine/selection"

export class FakeChild extends EventEmitter {
  stdout = new EventEmitter()
  stderr = new EventEmitter()
  signals: string[] = []
  /** Every line the driver wrote to the agent's stdin. */
  written: string[] = []
  stdin = { write: (chunk: string) => void this.written.push(chunk), end: () => void this.written.push("<end>"), on: () => {} }
  kill(signal: NodeJS.Signals = "SIGTERM") {
    this.signals.push(signal)
    return true
  }
  out(text: string) {
    this.stdout.emit("data", Buffer.from(text))
  }
  err(text: string) {
    this.stderr.emit("data", Buffer.from(text))
  }
  close(code: number | null = 0) {
    this.emit("close", code)
  }
}

export type Spawned = { command: string; args: string[]; cwd: string; child: FakeChild }

/** Claude Code's stream-json for `text`, in `pieces` deltas. */
export function claudeLines(text: string, pieces = 3): string[] {
  const size = Math.ceil(text.length / pieces)
  const deltas = Array.from({ length: pieces }, (_, i) => text.slice(i * size, (i + 1) * size)).filter(Boolean)
  return [
    { type: "system", subtype: "init" },
    { type: "stream_event", event: { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } } },
    ...deltas.map((t) => ({ type: "stream_event", event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: t } } })),
    { type: "result", subtype: "success", is_error: false, result: text },
  ].map((o) => JSON.stringify(o) + "\n")
}

/** The standing rules the session started with. */
export const systemOf = (s: Spawned) => s.args[s.args.indexOf("--append-system-prompt") + 1] ?? ""
/** The messages the agent was sent, in order. */
export const sentOf = (s: Spawned): string[] =>
  s.child.written.flatMap((line) => {
    try {
      const o = JSON.parse(line) as { type?: string; message?: { content?: unknown } }
      return o.type === "user" && typeof o.message?.content === "string" ? [o.message.content] : []
    } catch {
      return []
    }
  })
/** Everything the agent was told: the standing rules and the first message (the seed). */
export const promptOf = (s: Spawned) => `${systemOf(s)}\n\n${sentOf(s)[0] ?? ""}`
/** Every argv token but the standing rules. */
export const argvWithoutRules = (s: Spawned) => s.args.filter((_, i) => s.args[i - 1] !== "--append-system-prompt")

/** Claude Code as the installed agent, from the recorded initialize reply. */
export const CLAUDE_CHOICE: AgentChoice = {
  agentId: "claude-code",
  label: "Claude Code",
  ...catalogFromInitialize(JSON.parse(readFileSync(path.join(process.cwd(), "lib/chat-engine/fixtures/claude-initialize.json"), "utf8"))),
  levels: ["ask"],
}

// Waits on a deadline, not a count of event-loop turns: the same file and lock
// work takes far more turns on a loaded CI runner than on a laptop.
export async function until(check: () => boolean, ms = 4_000) {
  const end = Date.now() + ms
  while (!check() && Date.now() < end) await new Promise((r) => setTimeout(r, 2))
  if (!check()) throw new Error("timed out waiting")
}

export type Harness = {
  base: string
  root: string
  chatDir: string
  spawns: Spawned[]
  deps: (over?: Partial<EngineDeps>) => EngineDeps
}

export async function makeHarness(): Promise<Harness> {
  // Sessions live on globalThis: each test starts with none.
  _resetForTests()
  const base = await mkdtemp(path.join(os.tmpdir(), "alacran-chat-restart-"))
  const root = path.join(base, "acme")
  const chatDir = path.join(base, "data", "chats")
  await mkdir(path.join(root, "definitions/ontology"), { recursive: true })
  await writeFile(path.join(root, "definitions/ontology/company.yaml"), "company_summary:\n  name: Acme Bakes\n")
  const spawns: Spawned[] = []
  let ids = 0
  const agents = async () => [{ id: "acme", name: "Acme Bakes", rootPath: root, kind: "command-set" as const }]
  const deps = (over: Partial<EngineDeps> = {}): EngineDeps => ({
    agents,
    catalogs: async () => [CLAUDE_CHOICE],
    spawn: (command, args, options) => {
      const child = new FakeChild()
      spawns.push({ command, args, cwd: options.cwd, child })
      return child
    },
    startTimer: () => () => {},
    now: () => new Date("2026-12-10T10:00:00Z"),
    newId: () => `00000000-0000-4000-8000-${String(++ids).padStart(12, "0")}`,
    dataDir: chatDir,
    runTmpDir: path.join(base, "data", "run-tmp"),
    execFile: async () => ({ stdout: "", stderr: "" }),
    readPersona: async () => null,
    memory: {
      agents,
      storeDir: path.join(base, "data", "memory-proposals"),
      runDataRoot: path.join(base, "data", "company-runs"),
      execFile: async () => ({ stdout: "", stderr: "" }),
      now: () => new Date("2026-12-10T10:00:00Z"),
      sleep: () => new Promise((r) => setImmediate(r)),
      starterPath: path.join(process.cwd(), "templates/company-starter/docs/templates/ontology-starter.yaml"),
    },
    answerLocally: async () => null,
    newNonce: () => "0123456789abcdef",
    readSettings: async () => ({ tools: [], routines: [] }),
    sharedKnowledge: async () => "",
    connectedApps: async () => ({ apps: [] }),
    waitingTools: async () => [],
    readSkills: async () => [],
    listTools: async () => [],
    issueRelayToken: null,
    actions: { dir: path.join(base, "data", "tool-actions") },
    ...over,
  })
  return { base, root, chatDir, spawns, deps }
}
