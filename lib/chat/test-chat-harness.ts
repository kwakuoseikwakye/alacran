// Test-only: fake AI children and fully injected chat deps, shared by the chat-restart and compact tests.
// Every writer the answer path has is pointed into `base`, so no test writes real app data, and no real AI
// is ever spawned.
import { EventEmitter } from "node:events"
import { mkdir, mkdtemp, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { AI_EXECUTORS, type AiExecutorId } from "@/lib/ai-executors"
import type { ChatDeps } from "./answer"

export class FakeChild extends EventEmitter {
  stdout = new EventEmitter()
  stderr = new EventEmitter()
  signals: string[] = []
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

/** The prompt is the longest argv token. */
export const promptOf = (s: Spawned) => s.args.reduce((a, b) => (b.length > a.length ? b : a), "")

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
  executor: { id: AiExecutorId }
  deps: (over?: Partial<ChatDeps>) => ChatDeps
}

export async function makeHarness(): Promise<Harness> {
  const base = await mkdtemp(path.join(os.tmpdir(), "alacran-chat-restart-"))
  const root = path.join(base, "acme")
  const chatDir = path.join(base, "data", "chats")
  await mkdir(path.join(root, "definitions/ontology"), { recursive: true })
  await writeFile(path.join(root, "definitions/ontology/company.yaml"), "company_summary:\n  name: Acme Bakes\n")
  const spawns: Spawned[] = []
  const executor = { id: "claude-code" as AiExecutorId }
  let ids = 0
  const agents = async () => [{ id: "acme", name: "Acme Bakes", rootPath: root, kind: "command-set" as const }]
  const deps = (over: Partial<ChatDeps> = {}): ChatDeps => ({
    agents,
    resolveExecutor: async () => AI_EXECUTORS[executor.id],
    spawn: (command, args, options) => {
      const child = new FakeChild()
      spawns.push({ command, args, cwd: options.cwd, child })
      return child
    },
    startTimer: () => () => {},
    now: () => new Date("2026-12-10T10:00:00Z"),
    newId: () => `00000000-0000-4000-8000-${String(++ids).padStart(12, "0")}`,
    dataDir: chatDir,
    scratchDir: path.join(base, "data", "chat-scratch"),
    runTmpDir: path.join(base, "data", "run-tmp"),
    execFile: async () => ({ stdout: "", stderr: "" }),
    readPersona: async () => null,
    gatherContext: async () => "## docs/company-summary.md\nA bakery in Accra.",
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
    readSkills: async () => [],
    listTools: async () => [],
    issueRelayToken: null,
    actions: { dir: path.join(base, "data", "tool-actions") },
    ...over,
  })
  return { base, root, chatDir, spawns, executor, deps }
}
