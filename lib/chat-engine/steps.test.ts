import { describe, it, expect } from "vitest"
import { bashDoing, doingOf, capDetail, permissionVerb, STEP_DETAIL_MAX, stepFromAcpToolCall, stepFromClaudeToolUse } from "./steps"

const NOW = "2026-12-03T14:21:00Z"
const claude = (name: string, input: Record<string, unknown>) => {
  const s = stepFromClaudeToolUse("t1", name, input, "/c", NOW)
  return { kind: s.kind, title: s.title }
}

describe("stepFromClaudeToolUse", () => {
  it.each([
    ["read", "Read", { file_path: "/c/notes/a.md" }, "read", "Read notes/a.md"],
    ["edit", "Edit", { file_path: "/c/notes/a.md" }, "edit", "Edited notes/a.md"],
    ["write", "Write", { file_path: "/c/notes/b.md" }, "create", "Wrote notes/b.md"],
    ["grep", "Grep", { pattern: "renewal", path: "/c/notes" }, "search", 'Searched "renewal" in notes/'],
    ["glob", "Glob", { pattern: "**/*.md" }, "search", "Listed files matching **/*.md"],
    ["bash", "Bash", { command: "git status" }, "command", "Ran git status"],
    ["mcp", "mcp__notion__search", {}, "tool", "Used notion: search"],
    ["outside root", "Read", { file_path: "/etc/hosts" }, "read", "Read /etc/hosts"],
    ["unknown", "Frobnicate", {}, "other", "Frobnicate"],
  ])("%s", (_case, name, input, kind, title) => {
    expect(claude(name, input)).toEqual({ kind, title })
  })

  it("bash-long: a 300-character command is cut to 120 with an ellipsis", () => {
    const s = claude("Bash", { command: `echo ${"x".repeat(295)}` })
    expect(s.kind).toBe("command")
    expect(s.title.length).toBeLessThanOrEqual(120)
    expect(s.title.endsWith("…")).toBe(true)
  })

  it("starts running, at the time given", () => {
    expect(stepFromClaudeToolUse("t9", "Read", { file_path: "/c/x" }, "/c", NOW)).toMatchObject({ id: "t9", status: "running", startedAt: NOW })
  })
})

describe("stepFromAcpToolCall", () => {
  it("execute is a command", () => {
    expect(stepFromAcpToolCall({ toolCallId: "a", kind: "execute", title: "git status" }, "/c", NOW).kind).toBe("command")
  })
  it("an edit with a location names the file", () => {
    expect(stepFromAcpToolCall({ toolCallId: "a", kind: "edit", locations: [{ path: "/c/x.md" }] }, "/c", NOW)).toMatchObject({ kind: "edit", title: "Edited x.md" })
  })
  it("no kind is other, using its title", () => {
    expect(stepFromAcpToolCall({ toolCallId: "a", title: "Thinking about it" }, "/c", NOW)).toMatchObject({ kind: "other", title: "Thinking about it" })
  })
})

describe("capDetail (Review Focus 4)", () => {
  it("cuts a huge text and says how much was left out", () => {
    const out = capDetail("y".repeat(50_000))
    expect(out.length).toBeLessThanOrEqual(STEP_DETAIL_MAX + 40)
    expect(out.endsWith("\n… (30,000 more characters)")).toBe(true)
  })
  it("leaves a short text alone", () => {
    expect(capDetail("ok")).toBe("ok")
  })
})

describe("permissionVerb", () => {
  it("maps every kind to a plain verb", () => {
    expect(["command", "edit", "create", "delete", "move", "tool", "fetch", "read", "search", "other"].map((k) => permissionVerb(k as never))).toEqual([
      "run", "edit", "create", "delete", "move", "use", "fetch", "read", "search", "do",
    ])
  })
})

describe("present-tense labels", () => {
  const doing = (name: string, input: Record<string, unknown>) => stepFromClaudeToolUse("t1", name, input, "/c", NOW).doing
  it.each([
    ["Read", { file_path: "/c/notes.md" }, "Reading notes.md"],
    ["Edit", { file_path: "/c/notes.md" }, "Editing notes.md"],
    ["Write", { file_path: "/c/notes.md" }, "Writing notes.md"],
    ["Grep", { pattern: "tatami" }, "Searching for 'tatami'"],
    ["Glob", { pattern: "*.md" }, "Looking for files"],
    ["WebFetch", { url: "https://example.com/a" }, "Opening example.com"],
    ["WebSearch", { query: "q" }, "Searching the web for 'q'"],
    ["mcp__figma__whoami", {}, "Using figma"],
  ])("doing for %s", (name, input, want) => expect(doing(name, input)).toBe(want))

  it.each([
    ["git clone https://github.com/a/repo.git", "Cloning repo"],
    ["git pull", "Pulling"],
    ["git fetch origin", "Fetching"],
    ["git commit -m x", "Committing"],
    ["git push", "Pushing"],
    ["npm install", "Installing"],
    ["npm i x", "Installing"],
    ["pnpm install", "Installing"],
    ["yarn", "Installing"],
    ["yarn install", "Installing"],
    ["yarn add x", "Installing"],
    ["yarn test", "Running tests"],
    ["yarn build", "Building"],
    ["cd x", "Running cd x"],
    ["git clone --depth 1 https://github.com/a/repo.git", "Cloning repo"],
    ["pip install x", "Installing"],
    ["brew install x", "Installing"],
    ["npm test", "Running tests"],
    ["vitest run", "Running tests"],
    ["pytest", "Running tests"],
    ["npm run test", "Running tests"],
    ["npm run build", "Building"],
    ["next build", "Building"],
    ["ls -la", "Looking through files"],
    ["find . -name x", "Looking through files"],
    ["cat notes.md", "Reading notes.md"],
    ["curl https://x", "Downloading"],
    ["wget x", "Downloading"],
    ["make deploy", "Running make deploy"],
    ["cd app && git pull", "Pulling"],
    ["FOO=1 npm test", "Running tests"],
  ])("bashDoing %s", (cmd, want) => expect(bashDoing(cmd)).toBe(want))

  it("doingOf derives from kind for a saved step without doing", () => {
    const base = { id: "1", status: "done" as const, startedAt: NOW }
    expect(doingOf({ ...base, kind: "read", target: "a.md", title: "Read a.md" })).toBe("Reading a.md")
    expect(doingOf({ ...base, kind: "command", target: "git push", title: "Ran git push" })).toBe("Pushing")
    expect(doingOf({ ...base, kind: "other", title: "Frobnicate" })).toBe("Frobnicate")
  })
  it("doingOf covers edit, create, fetch and empty targets", () => {
    const base = { id: "1", status: "done" as const, startedAt: NOW, title: "T" }
    expect(doingOf({ ...base, kind: "edit", target: "a.md" })).toBe("Editing a.md")
    expect(doingOf({ ...base, kind: "create", target: "a.md" })).toBe("Writing a.md")
    expect(doingOf({ ...base, kind: "fetch", target: "https://example.com/x" })).toBe("Opening example.com")
    expect(doingOf({ ...base, kind: "fetch" })).toBe("T")
  })

  it("ACP steps never get an empty-target label", () => {
    expect(stepFromAcpToolCall({ toolCallId: "a", kind: "execute", title: "ls" }, "/c", NOW).doing).toBe("Looking through files")
    expect(stepFromAcpToolCall({ toolCallId: "b", kind: "execute" }, "/c", NOW).doing).toBe("Ran a command")
    expect(stepFromAcpToolCall({ toolCallId: "c", kind: "read", title: "Reading" }, "/c", NOW).doing).toBe("Reading")
    expect(stepFromAcpToolCall({ toolCallId: "d", kind: "delete", locations: [{ path: "/c/a.md" }] }, "/c", NOW).doing).toBe("Deleting a.md")
  })
})
