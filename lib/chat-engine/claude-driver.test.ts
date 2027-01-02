import { describe, it, expect, afterEach, vi } from "vitest"
import { EventEmitter } from "node:events"
import { readFileSync } from "node:fs"
import path from "node:path"
import { CHAT_READ_DENIES } from "@/lib/ai-executors"
import { OUTSIDE_TEXT_DIRS } from "@/lib/outside-text"
import { AUTO_UNAVAILABLE, bashFloorDenies, bashProtectedAsks, CHAT_DISALLOWED, claudeEngineArgs, claudeEngineSettings, CLAUDE_TOOLS, createClaudeDriver } from "./claude-driver"
import { LEVELS, type EngineEvent, type Selection } from "./types"
import { PROTECTED_CONFIG } from "./policy"

class FakeChild extends EventEmitter {
  stdout = new EventEmitter()
  stderr = new EventEmitter()
  written: string[] = []
  signals: string[] = []
  stdin = { write: (s: string) => void this.written.push(s), end: () => void this.written.push("<end>"), on: () => {} }
  kill(signal: NodeJS.Signals = "SIGTERM") {
    this.signals.push(signal)
    return true
  }
  lines(lines: string[]) {
    for (const l of lines) this.stdout.emit("data", Buffer.from(l.endsWith("\n") ? l : `${l}\n`))
  }
}

const SELECTION: Selection = { agentId: "claude-code", model: "opus", effort: "high", level: "ask" }
const KEYS = ["/data/run-tmp/", "/data/composio.json"]
const args = (over: Partial<Parameters<typeof claudeEngineArgs>[0]> = {}) => claudeEngineArgs({ system: "RULES", selection: SELECTION, supportsEffort: true, keyPaths: KEYS, ...over })
const after = (a: string[], flag: string) => a[a.indexOf(flag) + 1]

async function started(over: { stopGraceMs?: number } = {}, selection: Selection = SELECTION) {
  const child = new FakeChild()
  const spawned: { command: string; args: string[]; cwd: string }[] = []
  const driver = createClaudeDriver({ spawn: (command, a, o) => (spawned.push({ command, args: a, cwd: o.cwd }), child as never), now: () => "T", ...over })
  const events: EngineEvent[] = []
  driver.onEvent((e) => events.push(e))
  await driver.start({ system: "RULES", selection, cwd: "/c", keyPaths: KEYS, supportsEffort: true })
  return { child, driver, events, spawned }
}

afterEach(() => vi.useRealTimers())

const ASKING = LEVELS.filter((l) => l !== "full-access")

describe("claudeEngineArgs", () => {
  it("readOnly adds the file-changing tools to the denied list, and nothing else does", () => {
    const denied = (a: string[]) => after(a, "--disallowedTools").split(",")
    for (const t of ["Edit", "Write", "NotebookEdit"]) {
      expect(denied(args({ readOnly: true }))).toContain(t)
      expect(denied(args())).not.toContain(t)
    }
  })

  it.each(LEVELS)("args never grant more than asked, at %s", (level) => {
    const a = args({ selection: { ...SELECTION, level }, unattended: true })
    for (const flag of ["--strict-mcp-config", "--no-session-persistence", "-p"]) expect(a).toContain(flag)
    expect(after(a, "--permission-prompt-tool")).toBe("stdio")
    expect(after(a, "--permission-prompts")).toBe("host")
    const joined = a.join(" ")
    for (const never of ["--dangerously-skip-permissions", "bypassPermissions", "acceptEdits"]) expect(joined).not.toContain(never)
    expect(after(a, "--tools")).toBe(CLAUDE_TOOLS)
  })

  // AC2 (owner, 2026-12-12): Auto is Claude Code's own auto mode, the one the owner's Terminal runs through
  // `defaultMode: "auto"`. Ask is the mode that asks.
  it("Auto and approve-for-me use Claude Code's auto mode; Ask and Full access use the mode that asks, so every request reaches the app", () => {
    for (const level of ["auto-edits", "approve-for-me"] as const) expect(after(args({ selection: { ...SELECTION, level } }), "--permission-mode")).toBe("auto")
    expect(after(args({ selection: { ...SELECTION, level: "ask" } }), "--permission-mode")).toBe("manual")
    const full = args({ selection: { ...SELECTION, level: "full-access" } })
    // Never bypassPermissions: that mode asks nobody. decide() says yes, except to Alacrán's own saved keys.
    expect(after(full, "--permission-mode")).toBe("manual")
    expect(JSON.parse(after(full, "--settings"))).toEqual({})
  })

  it.each(LEVELS)("AC7: an unattended run uses the mode that asks and today's ask rules, at %s", (level) => {
    const a = args({ selection: { ...SELECTION, level }, unattended: true })
    expect(after(a, "--permission-mode")).toBe("manual")
    expect(JSON.parse(after(a, "--settings")).permissions.ask).toEqual(["Bash", "Edit(./definitions/**)", "Write(./definitions/**)"])
    expect(after(a, "--setting-sources")).toBe("")
    expect(a).toContain("--strict-mcp-config")
    expect(after(a, "--tools")).toBe(CLAUDE_TOOLS)
  })

  it("AC2: at Auto no command is forced to the app, and every file change still is; Ask is unchanged", () => {
    expect(JSON.parse(claudeEngineSettings({ unattended: false, level: "auto-edits" })).permissions.ask).toEqual(["Edit", "Write", "NotebookEdit", ...bashProtectedAsks()])
    expect(after(args({ selection: { ...SELECTION, level: "auto-edits" } }), "--settings")).toBe(claudeEngineSettings({ unattended: false, level: "auto-edits" }))
    for (const level of ["ask", "approve-for-me"] as const) {
      expect(JSON.parse(claudeEngineSettings({ unattended: false, level })).permissions.ask).toEqual(["Bash", "Edit(./definitions/**)", "Write(./definitions/**)"])
    }
    expect(claudeEngineSettings({ unattended: false })).toBe(claudeEngineSettings({ unattended: false, level: "ask" }))
  })

  // Security r0: at Auto a command that names an agent-config file still comes back to the app (decide() rule 4: a
  // card), so `echo >> CLAUDE.md` or `printf > .git/hooks/pre-commit` isn't left to the classifier alone.
  it("AC6: at Auto a command naming an instruction file, .claude/, .git/ or .mcp.json is asked about; no bare Bash rule", () => {
    const ask: string[] = JSON.parse(claudeEngineSettings({ unattended: false, level: "auto-edits" })).permissions.ask
    for (const rule of ["Bash(*AGENTS.md*)", "Bash(*CLAUDE.md*)", "Bash(*.claude*)", "Bash(*.git*)", "Bash(*.mcp.json*)", "Bash(*alacran-chat*)"]) expect(ask).toContain(rule)
    expect(ask).not.toContain("Bash")
    for (const r of bashProtectedAsks()) expect(r.slice(5, -1)).not.toMatch(/[,() ]/)
    expect(bashProtectedAsks()).toHaveLength(PROTECTED_CONFIG.length + 1)
  })

  // AC5: at Auto a command no longer comes to a card, so a command naming a floor path is refused by Claude Code.
  it.each(ASKING)("AC5: a command naming a key file, a .env or outside text is denied, in both shapes, at %s", (level) => {
    for (const unattended of [false, true]) {
      const denied = after(args({ selection: { ...SELECTION, level }, unattended }), "--disallowedTools").split(",")
      for (const rule of ["Bash(*secrets*)", "Bash(*.env*)", "Bash(*run-tmp*)", "Bash(*composio.json*)"]) expect(denied).toContain(rule)
      for (const dir of OUTSIDE_TEXT_DIRS) expect(denied).toContain(`Bash(*${dir.replace(/\/$/, "")}*)`)
    }
  })

  it("AC5: the floor names the voice key too, and no rule token can split the list", () => {
    const rules = bashFloorDenies(["/data/run-tmp/", "/data/composio.json", "/data/voice.json", "/odd/a,b(c)", "/odd/sp ace"])
    expect(rules).toContain("Bash(*voice.json*)")
    for (const r of rules) expect(r.slice(5, -1)).not.toMatch(/[,() ]/)
    expect(rules.some((r) => r.includes("a,b") || r.includes("sp ace"))).toBe(false)
  })

  it("effort is passed only when supported", () => {
    expect(after(args(), "--effort")).toBe("high")
    expect(args({ supportsEffort: false })).not.toContain("--effort")
    expect(args({ selection: { ...SELECTION, effort: undefined } })).not.toContain("--effort")
    expect(after(args(), "--model")).toBe("opus")
  })

  // Owner, 2026-12-23: Full access refuses nothing of the person's; Alacrán's own saved keys stay out of reach.
  it("at full access only Alacrán's own key files are denied", () => {
    const denied = after(args({ selection: { ...SELECTION, level: "full-access" } }), "--disallowedTools").split(",")
    for (const rule of ["Read(//data/run-tmp/**)", "Read(//data/composio.json*)", "Bash(*composio.json*)"]) expect(denied).toContain(rule)
    for (const rule of ["Read(./secrets/**)", "Read(./.env*)", "Bash(*.env*)", "Bash(*secrets*)", ...CHAT_READ_DENIES]) expect(denied).not.toContain(rule)
    expect(after(args({ selection: { ...SELECTION, level: "full-access" }, unattended: true }), "--disallowedTools").split(",")).toContain("Bash(*.env*)")
  })

  it.each(ASKING)("key files, .env files and outside-text folders are denied, and secrets/ is never written, at %s", (level) => {
    const denied = after(args({ selection: { ...SELECTION, level } }), "--disallowedTools").split(",")
    for (const rule of ["Read(./secrets/**)", "Edit(./secrets/**)", "Write(./secrets/**)", "Read(./.env*)", "Read(./**/.env*)", ...CHAT_READ_DENIES, "Read(//data/run-tmp/**)", "Read(//data/composio.json*)"]) {
      expect(denied).toContain(rule)
    }
  })

  it("settings ask for every command and every memory edit, with auto memory off", () => {
    expect(JSON.parse(claudeEngineSettings({ unattended: true }))).toEqual({ autoMemoryEnabled: false, permissions: { ask: ["Bash", "Edit(./definitions/**)", "Write(./definitions/**)"] } })
    expect(after(args({ unattended: true }), "--settings")).toBe(claudeEngineSettings({ unattended: true }))
  })

  it("the standing rules go in --append-system-prompt", () => {
    expect(after(args(), "--append-system-prompt")).toBe("RULES")
  })

  it("a chat's apps load from the file, and only the named read tools skip the app's own yes or no", () => {
    expect(args({ mcp: { configPath: "/tmp/run.json", tools: ["mcp__figma__get"] } }).slice(-4)).toEqual(["--mcp-config", "/tmp/run.json", "--allowedTools", "mcp__figma__get"])
    expect(args({ mcp: { configPath: "/tmp/run.json", tools: [] } }).slice(-2)).toEqual(["--mcp-config", "/tmp/run.json"])
    // Nobody there: a config with no read tools loads nothing.
    expect(args({ mcp: { configPath: "/tmp/run.json", tools: [] }, unattended: true })).not.toContain("--mcp-config")
  })

  it("a summary run gets no tools at all, in both shapes", () => {
    for (const unattended of [true, false]) expect(after(args({ noTools: true, unattended }), "--tools")).toBe("")
  })

  it("attended: loads every setting source, MCP server and default tool", () => {
    const a = args()
    for (const flag of ["--restricted", "--setting-sources", "--strict-mcp-config", "--tools"]) expect(a).not.toContain(flag)
    for (const flag of ["--no-session-persistence", "--permission-prompt-tool", "--settings", "--disallowedTools"]) expect(a).toContain(flag)
    expect(after(a, "--permission-prompt-tool")).toBe("stdio")
  })

  it("unattended: today's lockdown exactly", () => {
    const a = args({ unattended: true })
    expect(after(a, "--setting-sources")).toBe("")
    expect(a).toContain("--strict-mcp-config")
    expect(after(a, "--tools")).toBe(CLAUDE_TOOLS)
  })

  it("both shapes disallow the questions and plan-mode tools, alongside the existing denies", () => {
    for (const unattended of [true, false]) {
      const denied = after(args({ unattended }), "--disallowedTools").split(",")
      for (const n of ["AskUserQuestion", "EnterPlanMode", "ExitPlanMode", "Read(./secrets/**)"]) expect(denied).toContain(n)
    }
    expect(CHAT_DISALLOWED).toEqual(["AskUserQuestion", "EnterPlanMode", "ExitPlanMode"])
  })

  it("auto memory: the person's setting when attended, off when unattended", () => {
    const att = JSON.parse(claudeEngineSettings({ unattended: false }))
    const un = JSON.parse(claudeEngineSettings({ unattended: true }))
    expect(att).not.toHaveProperty("autoMemoryEnabled")
    expect(un.autoMemoryEnabled).toBe(false)
    expect(att.permissions.ask).toEqual(un.permissions.ask)
  })

  it("the app's own MCP config is still added when attended", () => {
    const a = args({ mcp: { configPath: "/tmp/run.json", tools: ["mcp__figma__get"] } })
    expect(after(a, "--mcp-config")).toBe("/tmp/run.json")
    expect(after(a, "--allowedTools")).toBe("mcp__figma__get")
  })
})

describe("createClaudeDriver", () => {
  it("spawns claude in the company folder, and a message goes in as one user line", async () => {
    const { driver, child, spawned } = await started()
    expect(spawned[0]).toMatchObject({ command: "claude", cwd: "/c" })
    driver.send("Tidy the notes")
    expect(JSON.parse(child.written[0])).toEqual({ type: "user", message: { role: "user", content: "Tidy the notes" } })
  })

  it("a recorded turn becomes text, steps, a permission and done", async () => {
    const { driver, child, events } = await started()
    driver.send("Tidy the notes")
    child.lines(readFileSync(path.join(__dirname, "fixtures/claude-turn.jsonl"), "utf8").split("\n").filter(Boolean))
    const shape = events.map((e) => (e.type === "text" ? `text:${e.delta}` : e.type === "step" ? `step:${e.step.id}:${e.step.status}` : e.type === "permission" ? `permission:${e.request.requestId}` : e.type === "break" || e.type === "thinking" ? e.type : `done:${e.stop}`))
    expect(shape).toEqual([
      "text:I'll read the ",
      "text:notes first.",
      "step:toolu_read:running",
      "step:toolu_read:done",
      "step:toolu_edit:running",
      // The same step again, now carrying the change, so the card shows what Allow approves.
      "step:toolu_edit:running",
      "permission:req-1",
      "step:toolu_edit:done",
      "break",
      "text:Done: one duplicate out.",
      "done:finished",
    ])
    const permission = events.find((e) => e.type === "permission") as Extract<EngineEvent, { type: "permission" }>
    expect(permission.request).toEqual({ requestId: "req-1", stepId: "toolu_edit", kind: "edit", toolName: "Edit", verb: "edit", target: "notes/plan.md", paths: ["/c/notes/plan.md"] })
    const edited = events.filter((e) => e.type === "step").pop() as Extract<EngineEvent, { type: "step" }>
    expect(edited.step).toMatchObject({ title: "Edited notes/plan.md", detail: { diff: { before: "- duplicate\n", after: "" } } })
    const done = events.pop() as Extract<EngineEvent, { type: "done" }>
    expect(done.usage).toEqual(expect.arrayContaining([expect.objectContaining({ type: "rate_limit_event" })]))
  })

  it("a search whose result reaches an outside-text folder marks its step, and an ordinary one doesn't", async () => {
    const { driver, child, events } = await started()
    driver.send("go")
    const use = (id: string) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id, name: "Grep", input: { pattern: "Acme" } }] } })
    const result = (id: string, text: string) => JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content: text }] } })
    child.lines([use("g1"), result("g1", "notes/plan.md:3:Acme"), use("g2"), result("g2", `${"x".repeat(20_000)}\nnotes/company/messages/2026-12-10.md:4:Acme says hi`)])
    const done = events.filter((e): e is Extract<EngineEvent, { type: "step" }> => e.type === "step" && e.step.status === "done")
    expect(done.map((e) => [e.step.id, e.step.outside ?? false])).toEqual([["g1", false], ["g2", true]])
  })

  it("an edit's change is on its step before the permission is asked, so the card can show it", async () => {
    const { driver, child, events } = await started()
    driver.send("go")
    child.lines([JSON.stringify({ type: "control_request", request_id: "r1", request: { subtype: "can_use_tool", tool_name: "Edit", tool_use_id: "t1", input: { file_path: "/c/notes/plan.md", old_string: "old line", new_string: "new line" } } })])
    const asked = events.findIndex((e) => e.type === "permission")
    const step = events.slice(0, asked).filter((e) => e.type === "step").pop()
    expect(step).toMatchObject({ type: "step", step: { id: "t1", detail: { diff: { before: "old line", after: "new line" } } } })
  })

  it("a command's permission request carries its full text for the policy", async () => {
    const { driver, child, events } = await started()
    driver.send("go")
    const long = `npm test -- ${"x".repeat(300)} && echo done >> AGENTS.md`
    child.lines([JSON.stringify({ type: "control_request", request_id: "r8", request: { subtype: "can_use_tool", tool_name: "Bash", input: { command: long } } })])
    const permission = events.find((e) => e.type === "permission") as Extract<EngineEvent, { type: "permission" }>
    expect(permission.request).toMatchObject({ kind: "command", command: long })
  })

  it("answer(allow) writes a success control_response echoing the input", async () => {
    const { driver, child } = await started()
    driver.send("go")
    child.lines([JSON.stringify({ type: "control_request", request_id: "r9", request: { subtype: "can_use_tool", tool_name: "Bash", input: { command: "git status" } } })])
    driver.answer("r9", true)
    expect(JSON.parse(child.written.pop()!)).toEqual({ type: "control_response", response: { subtype: "success", request_id: "r9", response: { behavior: "allow", updatedInput: { command: "git status" } } } })
  })

  it("answer(deny) writes behavior deny with the message, and a second answer writes nothing", async () => {
    const { driver, child } = await started()
    driver.send("go")
    child.lines([JSON.stringify({ type: "control_request", request_id: "r9", request: { subtype: "can_use_tool", tool_name: "Bash", input: { command: "rm -rf x" } } })])
    driver.answer("r9", false, "The person said no.")
    expect(JSON.parse(child.written.pop()!)).toEqual({ type: "control_response", response: { subtype: "success", request_id: "r9", response: { behavior: "deny", message: "The person said no." } } })
    const count = child.written.length
    driver.answer("r9", true)
    expect(child.written.length).toBe(count)
  })

  it("an unknown control request is answered with an error, never left waiting", async () => {
    const { driver, child } = await started()
    driver.send("go")
    child.lines([JSON.stringify({ type: "control_request", request_id: "h1", request: { subtype: "hook_callback" } })])
    expect(JSON.parse(child.written.pop()!)).toMatchObject({ type: "control_response", response: { subtype: "error", request_id: "h1" } })
  })

  it("stop sends interrupt, then kills after the grace period with no result", async () => {
    vi.useFakeTimers()
    const { driver, child, events } = await started({ stopGraceMs: 5_000 })
    driver.send("go")
    driver.stop()
    expect(JSON.parse(child.written.pop()!)).toMatchObject({ type: "control_request", request: { subtype: "interrupt" } })
    expect(child.signals).toEqual([])
    vi.advanceTimersByTime(5_000)
    expect(child.signals).toEqual(["SIGKILL"])
    child.emit("close", null)
    expect(events.pop()).toMatchObject({ type: "done", stop: "stopped" })
  })

  it("a result after a stop is a stopped answer and no kill follows", async () => {
    vi.useFakeTimers()
    const { driver, child, events } = await started()
    driver.send("go")
    driver.stop()
    child.lines([JSON.stringify({ type: "result", subtype: "error_during_execution", is_error: true })])
    vi.advanceTimersByTime(10_000)
    expect(child.signals).toEqual([])
    expect(events.pop()).toMatchObject({ type: "done", stop: "stopped" })
  })

  it("exit without result is a failed done carrying stderr", async () => {
    const { driver, child, events } = await started()
    driver.send("go")
    child.stderr.emit("data", Buffer.from("Invalid API key · Please run /login\n"))
    child.emit("close", 1)
    expect(events.pop()).toMatchObject({ type: "done", stop: "failed", error: "Invalid API key · Please run /login" })
  })

  it("a missing binary is a failed done with its code", async () => {
    const { driver, child, events } = await started()
    driver.send("go")
    child.emit("error", Object.assign(new Error("spawn claude ENOENT"), { code: "ENOENT" }))
    expect(events.pop()).toMatchObject({ type: "done", stop: "failed", errorCode: "ENOENT" })
  })

  describe("AC14: Auto that doesn't start in auto mode", () => {
    const AUTO: Selection = { ...SELECTION, level: "auto-edits" }
    const init = (permissionMode?: string) => JSON.stringify({ type: "system", subtype: "init", ...(permissionMode ? { permissionMode } : {}) })
    const ask = JSON.stringify({ type: "control_request", request_id: "r1", request: { subtype: "can_use_tool", tool_name: "Bash", input: { command: "ls" } } })

    it("an init line in another mode is one failed done naming auto mode, no permission, and the child killed", async () => {
      const { driver, child, events } = await started({}, AUTO)
      driver.send("go")
      child.lines([init("default"), ask])
      expect(events.filter((e) => e.type === "permission")).toEqual([])
      expect(events.filter((e) => e.type === "done")).toEqual([{ type: "done", stop: "failed", error: AUTO_UNAVAILABLE, usage: [], exited: true }])
      expect(AUTO_UNAVAILABLE).toMatch(/auto mode/)
      expect(child.signals).toEqual(["SIGTERM"])
      child.emit("close", 143)
      driver.send("again")
      expect(events.pop()).toMatchObject({ type: "done", stop: "failed", error: AUTO_UNAVAILABLE })
    })

    it("an init line in auto mode, or with no mode, carries on", async () => {
      for (const line of [init("auto"), init()]) {
        const { driver, child, events } = await started({}, AUTO)
        driver.send("go")
        child.lines([line, ask])
        expect(events.some((e) => e.type === "permission")).toBe(true)
        expect(child.signals).toEqual([])
      }
    })

    it("Ask is not checked", async () => {
      const { driver, child, events } = await started()
      driver.send("go")
      child.lines([init("default"), ask])
      expect(events.some((e) => e.type === "permission")).toBe(true)
      expect(child.signals).toEqual([])
    })
  })

  it("a message into a process that has gone fails at once, marked exited", async () => {
    const { driver, child, events } = await started()
    child.emit("close", 0)
    expect(events.pop()).toMatchObject({ type: "done", exited: true })
    driver.send("hello?")
    expect(events.pop()).toMatchObject({ type: "done", stop: "failed", exited: true })
  })

  it("close ends stdin and the process, and nothing is emitted after it", async () => {
    const { driver, child, events } = await started()
    driver.close()
    expect(child.written).toContain("<end>")
    expect(child.signals).toEqual(["SIGTERM"])
    child.emit("close", 0)
    expect(events).toEqual([])
  })
})

describe("card breaks and thinking", () => {
  const ev = (event: unknown) => JSON.stringify({ type: "stream_event", event })
  const textBlock = (t: string) => [ev({ type: "content_block_start", content_block: { type: "text" } }), ev({ type: "content_block_delta", delta: { type: "text_delta", text: t } })]
  const tool = JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: "t1", name: "Read", input: { file_path: "/c/a.md" } }] } })
  const kinds = (events: EngineEvent[]) => events.map((e) => e.type)

  it("text, then a tool_use, then text emits exactly one break between them", async () => {
    const { child, driver, events } = await started()
    driver.send("hi")
    child.lines([...textBlock("one"), tool, ...textBlock("two")])
    expect(kinds(events)).toEqual(["text", "step", "break", "text"])
    expect(events.filter((e) => e.type === "text").map((e) => (e as { delta: string }).delta)).toEqual(["one", "two"])
  })

  it("text, then a thinking block, then text emits no break", async () => {
    const { child, driver, events } = await started()
    driver.send("hi")
    child.lines([...textBlock("one"), ev({ type: "content_block_start", content_block: { type: "thinking" } }), ...textBlock("two")])
    expect(kinds(events)).toEqual(["text", "thinking", "text", "text"])
    expect(events.filter((e) => e.type === "text").map((e) => (e as { delta: string }).delta)).toEqual(["one", "\n\n", "two"])
  })

  it("a thinking block emits thinking once", async () => {
    const { child, driver, events } = await started()
    driver.send("hi")
    child.lines([
      ev({ type: "content_block_start", content_block: { type: "thinking" } }),
      ev({ type: "content_block_delta", delta: { type: "thinking_delta", thinking: "hmm" } }),
      ev({ type: "content_block_delta", delta: { type: "thinking_delta", thinking: "hmm" } }),
    ])
    expect(kinds(events)).toEqual(["thinking"])
  })

  it("a U+E000 in the agent's text is removed", async () => {
    const { child, driver, events } = await started()
    driver.send("hi")
    child.lines(textBlock("a\uE000b"))
    expect(events).toEqual([{ type: "text", delta: "ab" }])
  })

  it("the first text after a step emits no break when nothing was said before it", async () => {
    const { child, driver, events } = await started()
    driver.send("hi")
    child.lines([tool, ...textBlock("two")])
    expect(kinds(events)).toEqual(["step", "text"])
  })

  it("a delta that is only U+E000 does not cost a second break", async () => {
    const { child, driver, events } = await started()
    driver.send("hi")
    child.lines([...textBlock("one"), tool, ...textBlock("\uE000"), ...textBlock("x")])
    expect(kinds(events).filter((k) => k === "break")).toHaveLength(1)
  })

  it("a thinking block between a step and text does not cancel the break", async () => {
    const { child, driver, events } = await started()
    driver.send("hi")
    child.lines([...textBlock("one"), tool, ev({ type: "content_block_start", content_block: { type: "thinking" } }), ...textBlock("two")])
    expect(kinds(events)).toEqual(["text", "step", "thinking", "break", "text"])
  })
})

describe("subagent lines", () => {
  const P = "toolu_task1"
  const sub = (o: Record<string, unknown>, parent: string | null = P) => JSON.stringify({ ...o, parent_tool_use_id: parent })
  const ev = (event: unknown, parent: string | null = null) => sub({ type: "stream_event", event }, parent)
  const textBlock = (t: string, parent: string | null = null) => [ev({ type: "content_block_start", content_block: { type: "text" } }, parent), ev({ type: "content_block_delta", delta: { type: "text_delta", text: t } }, parent)]
  const asst = (content: unknown[], parent: string | null = P) => sub({ type: "assistant", message: { content } }, parent)
  const taskUse = asst([{ type: "tool_use", id: P, name: "Task", input: { description: "List notes" } }], null)
  const readUse = (parent: string | null = P) => asst([{ type: "tool_use", id: "toolu_r1", name: "Read", input: { file_path: "notes/a.md" } }], parent)
  const steps = (events: EngineEvent[]) => events.flatMap((e) => (e.type === "step" ? [e.step] : []))

  it("a subagent's words never reach the answer", async () => {
    const { child, driver, events } = await started()
    driver.send("hi")
    child.lines([...textBlock("main one"), asst([{ type: "text", text: "secret subagent words" }]), ev({ type: "content_block_delta", delta: { type: "text_delta", text: "more subagent words" } }, P), ...textBlock("main two")])
    expect(events.map((e) => (e.type === "text" ? e.delta : e.type))).toEqual(["main one", "\n\n", "main two"])
  })

  it("a subagent's tool call is a step under its parent, settled by its result", async () => {
    const { child, driver, events } = await started()
    driver.send("hi")
    child.lines([taskUse, readUse(), sub({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "toolu_r1", content: "ok" }] } })])
    const r = steps(events).filter((s) => s.id === "toolu_r1")
    expect(r.map((s) => [s.status, s.parent])).toEqual([["running", P], ["done", P]])
  })

  it("a step first seen through a permission request takes its parent from the later tool_use", async () => {
    const { child, driver, events } = await started()
    driver.send("hi")
    child.lines([
      taskUse,
      JSON.stringify({ type: "control_request", request_id: "q1", request: { subtype: "can_use_tool", tool_name: "Read", tool_use_id: "toolu_r1", input: { file_path: "notes/a.md" } } }),
      readUse(),
    ])
    expect(steps(events).filter((s) => s.id === "toolu_r1").at(-1)?.parent).toBe(P)
  })

  it("a subagent tool call with an unknown parent still shows", async () => {
    const { child, driver, events } = await started()
    driver.send("hi")
    child.lines([readUse("toolu_never_seen")])
    expect(steps(events)[0].parent).toBe("toolu_never_seen")
  })

  it("a subagent's permission request is matched to its step", async () => {
    const { child, driver, events } = await started()
    driver.send("hi")
    child.lines([taskUse, readUse(), JSON.stringify({ type: "control_request", request_id: "r1", request: { subtype: "can_use_tool", tool_name: "Read", tool_use_id: "toolu_r1", input: { file_path: "notes/a.md" } } })])
    const p = events.find((e) => e.type === "permission")
    expect(p && p.type === "permission" && p.request.stepId).toBe("toolu_r1")
  })

  it("a subagent's message_start doesn't make a card break in the main answer", async () => {
    const { child, driver, events } = await started()
    driver.send("hi")
    child.lines([...textBlock("one"), ev({ type: "message_start" }, P), ev({ type: "content_block_start", content_block: { type: "thinking" } }, P), ev({ type: "content_block_delta", delta: { type: "text_delta", text: "x" } }, P), JSON.stringify({ type: "stream_event", parent_tool_use_id: null, event: { type: "content_block_delta", delta: { type: "text_delta", text: " two" } } })])
    expect(events.map((e) => e.type)).toEqual(["text", "text"])
  })

  it("the Task step settles when its result arrives, output never answer text", async () => {
    const { child, driver, events } = await started()
    driver.send("hi")
    child.lines([taskUse, sub({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: P, content: "subagent report" }] } }, null)])
    const t = steps(events).filter((s) => s.id === P)
    expect(t.at(-1)?.status).toBe("done")
    expect(t.at(-1)?.detail?.output).toBe("subagent report")
    expect(events.some((e) => e.type === "text")).toBe(false)
  })

  it("a subagent's result line never ends the main turn", async () => {
    const { child, driver, events } = await started()
    driver.send("hi")
    child.lines([...textBlock("one"), sub({ type: "result", subtype: "success", is_error: false, result: "sub" }), ...textBlock(" two"), JSON.stringify({ type: "result", subtype: "success", is_error: false, parent_tool_use_id: null })])
    expect(events.map((e) => (e.type === "text" ? e.delta : e.type))).toEqual(["one", "\n\n", " two", "done"])
  })
})
