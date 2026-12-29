import { describe, it, expect } from "vitest"
import { mkdir, mkdtemp, realpath, rm, symlink } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { decide, taints, type PolicyInput } from "./policy"
import { LEVELS, type Level, type Step } from "./types"

/** Every level that asks about something. Full access asks about nothing, and has its own tests (rule 11). */
const ASKING = LEVELS.filter((l) => l !== "full-access")

// Every path exists and is its own real path, unless a test says otherwise.
const identity = async (p: string) => p
const run = (over: Partial<PolicyInput>, realpath: (p: string) => Promise<string | null> = identity) =>
  decide({ kind: "edit", paths: ["/c/notes/plan.md"], level: "ask", unattended: false, tainted: false, root: "/c", keyPaths: ["/data/run-tmp/", "/data/composio.json"], ...over }, { realpath })

describe("decide: one rule per step of the order", () => {
  it("1. unattended denies", async () => expect(await run({ unattended: true, level: "full-access" })).toBe("deny"))
  it("2. a key path is denied", async () => expect(await run({ kind: "read", paths: ["/data/run-tmp/x.json"] })).toBe("deny"))
  it("2. a key file's atomic-write temp copy is denied too", async () => expect(await run({ kind: "read", paths: ["/data/composio.json.123.tmp"] })).toBe("deny"))
  it("3. reading an outside-text folder is denied", async () => expect(await run({ kind: "search", paths: ["/c/notes/company/email-checks"] })).toBe("deny"))
  it("4. a command is a card", async () => expect(await run({ kind: "command", paths: [] })).toBe("card"))
  it("5. a path outside the company is a card", async () => expect(await run({ kind: "read", paths: ["/etc/hosts"] })).toBe("card"))
  it("5. a change that names no path is a card", async () => expect(await run({ kind: "edit", paths: [], level: "auto-edits" })).toBe("card"))
  it("6. a read inside is allowed", async () => expect(await run({ kind: "read", paths: ["/c/notes/plan.md"] })).toBe("allow"))
  // The chat's paperclip saves into state/uploads/ and names the file in the message: opening it needs no card.
  it("6. a file attached in the chat is read without a card, at every level", async () => {
    for (const level of LEVELS) expect(await run({ kind: "read", level, paths: ["/c/state/uploads/receipt.png"] }), level).toBe("allow")
  })
  it("7. the company memory is a card at Ask", async () => expect(await run({ level: "ask", paths: ["/c/definitions/x.yaml"] })).toBe("card"))
  it("7. a tool-configuration file is a card", async () => {
    for (const p of ["/c/.claude/settings.json", "/c/.git/config", "/c/AGENTS.md", "/c/sub/CLAUDE.md", "/c/.mcp.json", "/c/.agents/skills/x/SKILL.md"]) {
      expect(await run({ level: "auto-edits", paths: [p] })).toBe("card")
    }
  })
  it("8. tainted is a card at Ask", async () => expect(await run({ level: "ask", tainted: true })).toBe("card"))
  it("9. ask and approve-for-me card an edit", async () => {
    expect(await run({ level: "ask" })).toBe("card")
    expect(await run({ level: "approve-for-me" })).toBe("card")
  })
  it("10. auto-edits allows every file change inside the company, cards the rest", async () => {
    for (const kind of ["edit", "create", "delete", "move"] as const) expect(await run({ level: "auto-edits", kind })).toBe("allow")
    expect(await run({ level: "auto-edits", kind: "tool", paths: [] })).toBe("card")
  })
  // Owner, 2026-12-23: "Full access means full access. No midway allow deny."
  it("11. full access never asks about a command, a file or a web page: the company's own keys and folders outside it included", async () => {
    const full = (over: Partial<PolicyInput>) => run({ level: "full-access", tainted: true, ...over })
    for (const kind of ["read", "search", "edit", "create", "delete", "move", "command", "fetch"] as const)
      for (const paths of [[], ["/c/notes/a.md"], ["/c/definitions/ontology/company.yaml"], ["/c/AGENTS.md"], ["/c/.claude/settings.json"], ["/c/.env"], ["/c/secrets/k"], ["/c/notes/company/messages/x.md"], ["/tmp/x"]])
        expect(await full({ kind, paths }), `${kind} ${paths}`).toBe("allow")
    expect(await full({ kind: "command", paths: [], command: "ls .claude .agents notes/company/messages && cat .env" })).toBe("allow")
  })
  // Owner, 2026-12-29: "whatever the terminal has access to execute, the chat should have the same permissions. For eg.
  // Playwright, every time I need to accept permissions."
  it("11. full access runs the person's own tools too, and every step the app can't name: nothing there is a card", async () => {
    // Claude Code names an MCP server's step "tool"; Codex and Antigravity report it as "other".
    for (const kind of ["tool", "other", "agent", "skill", "plan"] as const)
      for (const tainted of [false, true])
        for (const team of [undefined, "build"] as const) expect(await run({ level: "full-access", kind, paths: [], tainted, team }), kind).toBe("allow")
    // The levels that ask still do.
    for (const level of ASKING) expect(await run({ level, kind: "tool", paths: [] }), level).toBe("card")
  })
  it("11. a team's planner and checker still ask for a tool: it could change what they may not", async () => {
    for (const team of ["plan", "check"] as const)
      for (const kind of ["tool", "other"] as const) expect(await run({ level: "full-access", kind, paths: [], team }), kind).toBe("card")
  })
  it("11. an app connected in Alacrán keeps its card at full access: its screens say what it sends waits for an OK", async () => {
    for (const team of [undefined, "build"] as const) expect(await run({ level: "full-access", kind: "tool", paths: [], app: true, team })).toBe("card")
    expect(await run({ level: "full-access", kind: "tool", paths: [], app: true, unattended: true })).toBe("deny")
  })
  it("11. a tool that names one of Alacrán's own saved keys is refused at full access as well", async () => {
    expect(await run({ level: "full-access", kind: "tool", paths: ["/data/composio.json"] })).toBe("deny")
  })
  it("11. at full access Alacrán's own saved keys, a planner's or checker's change, and an unattended turn are still refused", async () => {
    const full = (over: Partial<PolicyInput>) => run({ level: "full-access", ...over })
    expect(await full({ kind: "read", paths: ["/data/composio.json"] })).toBe("deny")
    expect(await full({ kind: "read", paths: ["/data/run-tmp/x.json"] })).toBe("deny")
    for (const team of ["plan", "check"] as const) expect(await full({ team })).toBe("deny")
    expect(await full({ team: "check", kind: "command", paths: [] })).toBe("allow")
    expect(await full({ unattended: true, kind: "command", paths: [] })).toBe("deny")
  })
})

describe("decide: team roles", () => {
  it("lets a team builder change a file inside the company at Ask, even after a command tainted the session", async () => {
    expect(await run({ kind: "edit", paths: ["/c/notes/a.md"], level: "ask", tainted: true, team: "build" })).toBe("allow")
  })
  it("still cards a team builder's write to company memory and to agent config", async () => {
    expect(await run({ kind: "edit", paths: ["/c/definitions/ontology/company.yaml"], level: "ask", team: "build" })).toBe("card")
    expect(await run({ kind: "edit", paths: ["/c/AGENTS.md"], level: "auto-edits", team: "build" })).toBe("card")
  })
  it("still cards a team builder's write outside the company, and denies key files", async () => {
    expect(await run({ kind: "create", paths: ["/tmp/x.md"], level: "auto-edits", team: "build" })).toBe("card")
    expect(await run({ kind: "edit", paths: ["/c/secrets/k"], level: "auto-edits", team: "build" })).toBe("deny")
  })
  it("denies every change from a team planner or checker, at every level", async () => {
    for (const team of ["plan", "check"] as const)
      for (const level of ["ask", "auto-edits"] as const) expect(await run({ kind: "edit", paths: ["/c/notes/a.md"], level, team }), `${team} ${level}`).toBe("deny")
  })
  it("denies a planner's or checker's write into Claude's memory folder too", async () => {
    for (const team of ["plan", "check"] as const)
      for (const kind of ["edit", "create"] as const) expect(await run({ kind, paths: ["/mem/x.md"], memoryDir: "/mem", level: "ask", team }), `${team} ${kind}`).toBe("deny")
  })
  it("treats a team checker's command like any command at its level", async () => {
    expect(await run({ kind: "command", command: "npm test", paths: [], level: "ask", team: "check" })).toBe("card")
  })
})

describe("decide: the security review's cases", () => {
  it("a dangling link inside the company is a card at every level that asks, never an allow", async () => {
    // notes/link.md is there (lstat finds it) but has no real path: it points outside, at nothing yet.
    const realpath = async (p: string) => (p === "/c/notes/link.md" ? null : p)
    for (const level of ASKING) {
      expect(await decide({ kind: "create", paths: ["/c/notes/link.md"], level, unattended: false, tainted: false, root: "/c", keyPaths: [] }, { realpath, exists: async (p) => p === "/c/notes/link.md" })).toBe("card")
    }
  })
  it("on a real disk: a write through a dangling link to outside the company is never allowed", async () => {
    const base = await realpath(await mkdtemp(path.join(os.tmpdir(), "policy-link-")))
    try {
      const root = path.join(base, "co")
      await mkdir(path.join(root, "notes"), { recursive: true })
      await symlink(path.join(base, "outside", "planted.sh"), path.join(root, "notes", "link.md"))
      for (const level of ASKING) {
        expect(await decide({ kind: "create", paths: [path.join(root, "notes", "link.md")], level, unattended: false, tainted: false, root, keyPaths: [] }), level).toBe("card")
      }
    } finally {
      await rm(base, { recursive: true, force: true })
    }
  })
  it("a path that isn't there yet still resolves through its parent", async () => {
    const realpath = async (p: string) => (p === "/c/notes/new.md" ? null : p)
    expect(await decide({ kind: "create", paths: ["/c/notes/new.md"], level: "full-access", unattended: false, tainted: false, root: "/c", keyPaths: [] }, { realpath, exists: async () => false })).toBe("allow")
  })
  it("a .env file is denied, at the root or nested, read or written", async () => {
    for (const p of ["/c/.env", "/c/app/.env.local", "/c/.envrc"]) {
      for (const kind of ["read", "edit"] as const) expect(await run({ kind, paths: [p], level: "auto-edits" })).toBe("deny")
    }
  })
  it("what linked companies share is readable, as in the Terminal (owner, 2026-12-14)", async () => {
    expect(await run({ kind: "read", paths: ["/c/state/shared-knowledge.md"], level: "ask" })).toBe("allow")
  })
  it("the company's other chats are readable, and only reading: a change there is a card", async () => {
    const chats = "/data/chats/acme/assistant"
    expect(await run({ kind: "read", paths: [`${chats}/a.jsonl`], level: "ask", chatsDir: chats })).toBe("allow")
    expect(await run({ kind: "search", paths: [chats], level: "ask", chatsDir: chats })).toBe("allow")
    expect(await run({ kind: "edit", paths: [`${chats}/a.jsonl`], level: "auto-edits", chatsDir: chats })).toBe("card")
    // Another company's chats are not this one's.
    expect(await run({ kind: "read", paths: ["/data/chats/other/assistant/a.jsonl"], level: "ask", chatsDir: chats })).toBe("card")
  })
  it("the instruction files an agent loads by itself are a card at Auto", async () => {
    for (const p of ["/c/CLAUDE.local.md", "/c/GEMINI.md", "/c/AGENTS.override.md"]) expect(await run({ level: "auto-edits", paths: [p] })).toBe("card")
  })
})

describe("decide: the named cases", () => {
  it("auto-edits allows an edit to notes/plan.md", async () => expect(await run({ level: "auto-edits" })).toBe("allow"))
  it("auto-edits allows a delete inside the company", async () => expect(await run({ level: "auto-edits", kind: "delete" })).toBe("allow"))
  // Owner, 2026-12-12: the company memory is a card at Auto only once outside text has arrived.
  it("auto-edits allows an untainted edit under definitions/, and cards it once tainted", async () => {
    expect(await run({ level: "auto-edits", paths: ["/c/definitions/ontology/company.yaml"] })).toBe("allow")
    expect(await run({ level: "auto-edits", tainted: true, paths: ["/c/definitions/ontology/company.yaml"] })).toBe("card")
  })
  it("auto-edits still cards an edit to AGENTS.md", async () => expect(await run({ level: "auto-edits", paths: ["/c/AGENTS.md"] })).toBe("card"))
  // Owner, 2026-12-13: at Auto a command runs like the Terminal, even one Claude Code asked about, even after outside text.
  it("auto-edits allows a command", async () => {
    expect(await run({ level: "auto-edits", kind: "command", paths: [], command: "npm test && git log -3" })).toBe("allow")
    expect(await run({ level: "auto-edits", tainted: true, kind: "command", paths: [], command: "ls -la notes" })).toBe("allow")
    // A chat it opens may run at Full access, so at Auto opening one is asked first.
    expect(await run({ level: "auto-edits", kind: "command", paths: [], command: '~/.local/bin/alacran-chat new co "hi"' })).toBe("card")
    expect(await run({ level: "full-access", kind: "command", paths: [], command: "alacran-chat companies" })).toBe("allow")
  })
  it("auto-edits still cards a command naming agent config, a key file, .env or outside text", async () => {
    for (const command of ["echo x >> AGENTS.md", "cat .git/config", "cat secrets/token", "cat .env.local", "ls notes/company/email-checks", "cat /data/composio.json"]) {
      expect(await run({ level: "auto-edits", kind: "command", paths: [], command })).toBe("card")
    }
  })
  // Owner, 2026-12-14 ("it's always asking"): these came to cards in a real chat only for naming AGENTS.md or `.git`.
  it("auto-edits runs a command that only reads an instruction file, or names .git only inside another word", async () => {
    for (const command of [
      "git diff AGENTS.md lib/team/types.ts; git diff CHANGELOG.md | head -60",
      "sed -n 690,706p README.md; sed -n 372,380p AGENTS.md; /usr/bin/grep -n \"^## v28\\|^### What's new\" CHANGELOG.md | head -3",
      "cd /tmp/x && git log --oneline -3 && cat CLAUDE.md 2>/dev/null",
      "git remote get-url origin | grep -q \"/alacran.git\" && echo app",
      "cat .gitignore; ls .github",
    ]) expect(await run({ level: "auto-edits", kind: "command", paths: [], command })).toBe("allow")
  })
  it("auto-edits still cards a command that changes an instruction file or reaches a config folder", async () => {
    for (const command of [
      "git add AGENTS.md && git commit -m x",
      "cat AGENTS.md | tee CLAUDE.md",
      "sed -i '' s/a/b/ AGENTS.md",
      "sed -n 'w AGENTS.md' x",
      "cat $(echo > AGENTS.md)",
      "echo x >AGENTS.md",
      "git -c core.pager=sh log AGENTS.md",
      "cat ~/.claude/settings.json",
      "ls repo/.git",
      "cat .mcp.json",
    ]) expect(await run({ level: "auto-edits", kind: "command", paths: [], command })).toBe("card")
  })
  // Owner, 2026-12-18 ("keeps asking permission for bash commands even though it's on auto mode"): every card in the
  // real chats was a read of skills or memory notes that named `.agents` or `.claude`.
  it("auto-edits runs a read of a text file in a config folder, or a listing of one", async () => {
    for (const command of [
      "cat .agents/skills/alacran-dev-team/SKILL.md; echo ----; cat /Users/me/.claude/projects/-x/memory/{start,end}.md",
      "sed -n '1,120p' /Users/me/co/.agents/skills/alacran-dev-team/SKILL.md",
      "cat /Users/me/.claude/projects/-x/memory/release.md; echo ----; git fetch -q origin 2>&1 | tail -2; git log --oneline -3",
      "ls /Users/me/co/records/engineering/ | grep 2026 | head -3; ls /Users/me/co/.agents/skills/alacran-dev-team/roles/",
      "grep -n name .claude/skills/x/SKILL.md ~/.gemini/GEMINI.md",
    ]) expect(await run({ level: "auto-edits", kind: "command", paths: [], command })).toBe("allow")
  })
  it("auto-edits still cards a config-folder command that reads more than text, or does more than read", async () => {
    for (const command of [
      "cat ~/.claude/.credentials.json",
      "grep -r token ~/.claude",
      "cat ~/.claude/*",
      "cat ~/.claude/projects/-x/abc.jsonl",
      "cd ~/.claude && cat x.md",
      "cp notes.md .claude/skills/x/SKILL.md",
      "echo hi > .agents/skills/x/SKILL.md",
      "cat .agents/skills/x/SKILL.md $(rm -rf x)",
      "cat .agents/skills/x/SKILL.md & rm .agents/skills/x/SKILL.md",
      "cat README.md & echo x > AGENTS.md",
      "cat ~/.gemini/oauth_creds.json",
    ]) expect(await run({ level: "auto-edits", kind: "command", paths: [], command })).toBe("card")
  })
  it("auto-edits cards a command whose text it was not given", async () => expect(await run({ level: "auto-edits", kind: "command", paths: [] })).toBe("card"))
  it("ask cards a command", async () => expect(await run({ level: "ask", kind: "command", paths: [], command: "ls" })).toBe("card"))
  it("auto-edits allows an in-company edit after outside text, like the Terminal", async () => expect(await run({ level: "auto-edits", tainted: true })).toBe("allow"))
  it("auto-edits cards an edit outside the company", async () => expect(await run({ level: "auto-edits", paths: ["/elsewhere/x.md"] })).toBe("card"))
  it("ask cards an edit", async () => expect(await run({ level: "ask" })).toBe("card"))
  it("ask allows a read of notes/plan.md", async () => expect(await run({ kind: "read" })).toBe("allow"))
  it("a relative path is read against the company", async () => expect(await run({ kind: "read", paths: ["notes/plan.md"] })).toBe("allow"))
  it.each(ASKING)("a read of notes/company/messages/x.md is denied at %s", async (level: Level) =>
    expect(await run({ level, kind: "read", paths: ["/c/notes/company/messages/x.md"] })).toBe("deny"))
  it.each(ASKING)("a read of secrets/key.txt is denied at %s", async (level: Level) =>
    expect(await run({ level, kind: "read", paths: ["/c/secrets/key.txt"] })).toBe("deny"))
  it("a symlink inside the company that points outside is carded", async () => {
    const real = async (p: string) => (p.startsWith("/c/link") ? p.replace("/c/link", "/elsewhere") : p)
    expect(await run({ level: "auto-edits", paths: ["/c/link/x"] }, real)).toBe("card")
  })
  it("a symlink inside the company that points at secrets is denied", async () => {
    const real = async (p: string) => (p.startsWith("/c/notes/k") ? p.replace("/c/notes/k", "/c/secrets/k") : p)
    expect(await run({ kind: "read", paths: ["/c/notes/k"] }, real)).toBe("deny")
  })
  it("a new file whose parent symlinks outside is carded", async () => {
    const real = async (p: string) => (p === "/c/link/new.md" ? null : p === "/c/link" ? "/elsewhere" : p)
    expect(await run({ level: "auto-edits", kind: "create", paths: ["/c/link/new.md"] }, real)).toBe("card")
  })
  it("a new file under an ordinary folder is allowed at full access", async () => {
    const real = async (p: string) => (p === "/c/notes/new.md" ? null : p)
    expect(await run({ level: "full-access", kind: "create", paths: ["/c/notes/new.md"] }, real)).toBe("allow")
  })
  it("unattended denies even a read", async () => expect(await run({ unattended: true, kind: "read" })).toBe("deny"))
})

describe("taints", () => {
  const step = (kind: Step["kind"], status: Step["status"]): Step => ({ id: "s", kind, title: "x", status, startedAt: "t" })
  it("a finished command taints", () => expect(taints(step("command", "done"))).toBe(true))
  it("a failed command taints", () => expect(taints(step("command", "failed"))).toBe(true))
  it("a running command does not", () => expect(taints(step("command", "running"))).toBe(false))
  it("a search whose result reached an outside-text folder taints", () => expect(taints({ ...step("search", "done"), outside: true })).toBe(true))
  it("an ordinary search does not", () => expect(taints(step("search", "done"))).toBe(false))
  it("a denied command does not", () => expect(taints(step("command", "denied"))).toBe(false))
  it("a finished read does not", () => expect(taints(step("read", "done"))).toBe(false))
  it("a finished connected-tool step taints", () => expect(taints(step("tool", "done"))).toBe(true))
})

describe("memory folder, subagents and web text", () => {
  const mem = "/cfg/projects/-c/memory"
  const KINDS = ["agent", "skill", "plan"] as const
  it("subagent, skill and planning requests are allowed at every level when someone is there", async () => {
    for (const kind of KINDS) for (const level of LEVELS) expect(await run({ kind, level, paths: [] }), `${kind} ${level}`).toBe("allow")
  })
  it("…and denied when nobody is there", async () => {
    for (const kind of KINDS) expect(await run({ kind, paths: [], unattended: true })).toBe("deny")
  })
  it("reading Claude Code's memory folder is allowed; writing it is allowed until outside text arrives, then a card", async () => {
    const p = [`${mem}/MEMORY.md`]
    for (const kind of ["read", "edit", "create"] as const) expect(await run({ kind, paths: p, memoryDir: mem })).toBe("allow")
    expect(await run({ kind: "read", paths: p, memoryDir: mem, tainted: true })).toBe("allow")
    for (const kind of ["edit", "create"] as const) expect(await run({ kind, paths: p, memoryDir: mem, tainted: true })).toBe("card")
  })
  it("a `..` out of the memory folder is not memory", async () =>
    expect(await run({ kind: "edit", paths: [`${mem}/../../x.md`], memoryDir: mem })).toBe("card"))
  it("a key file inside the memory folder is still denied", async () =>
    expect(await run({ kind: "read", paths: [`${mem}/.env`], memoryDir: mem })).toBe("deny"))
  it("a path outside both the company and the memory folder still gets a card", async () =>
    expect(await run({ kind: "read", paths: ["/etc/hosts"], memoryDir: mem })).toBe("card"))
  it("a sibling folder sharing the memory folder's name prefix is not memory", async () =>
    expect(await run({ kind: "edit", paths: [`${mem}-evil/x.md`], memoryDir: mem })).toBe("card"))
  it("one path outside the memory folder makes the whole request a card", async () =>
    expect(await run({ kind: "edit", paths: [`${mem}/MEMORY.md`, "/etc/hosts"], memoryDir: mem })).toBe("card"))
  it("a memory folder inside the company gets no memory exemption", async () =>
    expect(await run({ kind: "edit", paths: ["/c/definitions/x.yaml"], memoryDir: "/c/definitions" })).toBe("card"))
  it("on a real disk: a link inside the memory folder pointing outside it is not allowed", async () => {
    const base = await realpath(await mkdtemp(path.join(os.tmpdir(), "policy-mem-")))
    try {
      const memory = path.join(base, "mem")
      await mkdir(memory, { recursive: true })
      await symlink(path.join(base, "outside.md"), path.join(memory, "link.md"))
      expect(await decide({ kind: "edit", paths: [path.join(memory, "link.md")], level: "auto-edits", unattended: false, tainted: false, root: path.join(base, "co"), keyPaths: [], memoryDir: memory })).not.toBe("allow")
    } finally {
      await rm(base, { recursive: true, force: true })
    }
  })
  it("taints: a finished web step taints; a running one doesn't", () => {
    const step = (status: Step["status"]) => ({ id: "1", kind: "fetch", status }) as Step
    expect(taints(step("done"))).toBe(true)
    expect(taints(step("failed"))).toBe(true)
    expect(taints(step("running"))).toBe(false)
  })
})

// Owner, 2026-12-12: "Auto" works like the Terminal. What goes is the card on every change and the taint that cards
// every edit after a command; what stays is below.
describe("decide at Auto (2026-12-12)", () => {
  const auto = (over: Partial<PolicyInput>) => run({ level: "auto-edits", ...over })
  it("AC3: edit, create, delete and move inside the company go ahead, before and after outside text", async () => {
    for (const tainted of [false, true]) for (const kind of ["edit", "create", "delete", "move"] as const) expect(await auto({ kind, tainted }), `${kind} ${tainted}`).toBe("allow")
  })
  it("AC5: the floor holds whatever the taint: key files, .env, secrets/, and outside text", async () => {
    for (const tainted of [false, true]) {
      for (const p of ["/c/secrets/k.txt", "/c/.env", "/c/app/.env.local", "/data/run-tmp/x.json", "/data/composio.json"]) {
        for (const kind of ["read", "edit"] as const) expect(await auto({ kind, paths: [p], tainted }), p).toBe("deny")
      }
      for (const p of ["/c/notes/company/messages/x.md", "/c/notes/company/email-checks/y.md"]) expect(await auto({ kind: "read", paths: [p], tainted }), p).toBe("deny")
    }
  })
  it("AC6: protected config is a card, tainted or not", async () => {
    for (const tainted of [false, true]) for (const p of ["/c/AGENTS.md", "/c/.claude/x", "/c/.git/config", "/c/CLAUDE.md", "/c/.mcp.json"]) expect(await auto({ paths: [p], tainted }), p).toBe("card")
  })
  it("AC6: outside the company, unresolvable, or a change with no path is a card", async () => {
    expect(await auto({ paths: ["/elsewhere/x.md"] })).toBe("card")
    const dangling = { realpath: async (p: string) => (p === "/c/notes/link.md" ? null : p), exists: async (p: string) => p === "/c/notes/link.md" }
    expect(await decide({ kind: "edit", paths: ["/c/notes/link.md"], level: "auto-edits", unattended: false, tainted: false, root: "/c", keyPaths: [] }, dangling)).toBe("card")
    expect(await auto({ kind: "delete", paths: [] })).toBe("card")
  })
  it("AC6: a write to Claude Code's memory folder after outside text is a card", async () => {
    const mem = "/cfg/projects/-c/memory"
    expect(await auto({ kind: "edit", paths: [`${mem}/MEMORY.md`], memoryDir: mem })).toBe("allow")
    expect(await auto({ kind: "edit", paths: [`${mem}/MEMORY.md`], memoryDir: mem, tainted: true })).toBe("card")
  })
  it("AC7: an unattended turn denies everything at Auto too", async () => {
    for (const kind of ["edit", "command", "read"] as const) expect(await auto({ kind, unattended: true })).toBe("deny")
  })
})
