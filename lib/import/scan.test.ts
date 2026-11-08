import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { scanThisMac } from "./scan"

let home: string
let outside: string
beforeEach(async () => {
  home = await mkdtemp(path.join(tmpdir(), "scan-home-"))
  outside = await mkdtemp(path.join(tmpdir(), "scan-outside-"))
})
afterEach(async () => {
  await rm(home, { recursive: true, force: true })
  await rm(outside, { recursive: true, force: true })
})

async function put(rel: string, text: string | Buffer) {
  const file = path.join(home, ...rel.split("/"))
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, text)
}
const skill = (name: string, description: string) => `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n`
const scan = () => scanThisMac({ home, env: {} })

describe("scanThisMac — skills", () => {
  it("finds every source shape and skips dot folders, .system and folders without SKILL.md", async () => {
    await put(".claude/skills/writer/SKILL.md", skill("writer", "Writes copy"))
    await put(".claude/skills/writer/notes.md", "extra")
    await put(".claude/skills/.bucket-x/hidden/SKILL.md", skill("hidden", "no"))
    await put(".claude/skills/empty/readme.md", "no skill file")
    await put(".claude/skills/synced/aaa_bbb/syncer/SKILL.md", skill("syncer", "Synced one"))
    await put(".claude/skills/synced/.bucket-1/nope/SKILL.md", skill("nope", "no"))
    await put(".codex/skills/.system/builtin/SKILL.md", skill("builtin", "no"))
    await put(".codex/skills/coder/SKILL.md", skill("coder", "Codes"))
    await put(".codex/prompts/review.md", "# Review a pull request\n\nDo it.\n")
    await put(".agents/skills/shared/SKILL.md", skill("shared", "Shared"))
    await put(".kiro/skills/kiro-one/SKILL.md", skill("kiro-one", "Kiro"))
    await put(".kimi/skills/kimi-one/SKILL.md", skill("kimi-one", "Kimi"))
    await put(".kimi-code/skills/kc-one/SKILL.md", "no frontmatter at all")

    const result = await scan()
    const byName = Object.fromEntries(result.skills.map((s) => [s.name, s]))
    expect(Object.keys(byName).sort()).toEqual(["coder", "kc-one", "kimi-one", "kiro-one", "review", "shared", "syncer", "writer"])
    expect(byName.writer).toMatchObject({ description: "Writes copy", source: "Claude", files: 2 })
    expect(byName.writer.blocked).toBeUndefined()
    expect(byName.writer.path).toBe(path.join(home, ".claude/skills/writer"))
    expect(byName.syncer.source).toBe("Claude (synced)")
    expect(byName.review).toMatchObject({ description: "Review a pull request", source: "Codex", files: 1 })
    expect(byName["kc-one"]).toMatchObject({ description: "", source: "Kimi Code" })
    expect(result.sources.map((s) => s.label)).toEqual(["Claude", "Claude (synced)", "Codex", "Shared agent skills", "Kiro", "Kimi", "Kimi Code"])
    expect(result.sources.find((s) => s.label === "Codex")).toEqual({ label: "Codex", skills: 2, tools: 0 })
  })

  it("keeps the first source for a duplicate name and lists the rest as alsoIn", async () => {
    await put(".claude/skills/dup/SKILL.md", skill("dup", "first"))
    await put(".codex/skills/dup/SKILL.md", skill("dup", "second"))
    await put(".kiro/skills/dup/SKILL.md", skill("dup", "third"))
    const { skills, sources } = await scan()
    expect(skills).toHaveLength(1)
    expect(skills[0]).toMatchObject({ description: "first", source: "Claude", alsoIn: ["Codex", "Kiro"] })
    expect(sources).toEqual([{ label: "Claude", skills: 1, tools: 0 }])
  })

  it("blocks a symlinked skill folder, a symlinked SKILL.md and a link inside a skill", async () => {
    await mkdir(path.join(outside, "ssh"), { recursive: true })
    await writeFile(path.join(outside, "ssh/SKILL.md"), skill("ssh", "x"))
    await mkdir(path.join(home, ".claude/skills"), { recursive: true })
    await symlink(path.join(outside, "ssh"), path.join(home, ".claude/skills/linked"))
    await mkdir(path.join(home, ".claude/skills/mdlink"), { recursive: true })
    await symlink(path.join(outside, "ssh/SKILL.md"), path.join(home, ".claude/skills/mdlink/SKILL.md"))
    await put(".claude/skills/inner/SKILL.md", skill("inner", "ok"))
    await symlink(outside, path.join(home, ".claude/skills/inner/escape"))

    const byName = Object.fromEntries((await scan()).skills.map((s) => [s.name, s]))
    for (const n of ["linked", "mdlink", "inner"]) expect(byName[n].blocked).toBe("contains a link to somewhere else")
  })

  it("blocks a skill over 200 files or 2 MB", async () => {
    await put(".claude/skills/many/SKILL.md", skill("many", "lots"))
    for (let i = 0; i < 201; i++) await put(`.claude/skills/many/f/${i}.txt`, "x")
    await put(".claude/skills/huge/SKILL.md", skill("huge", "big"))
    await put(".claude/skills/huge/blob.bin", Buffer.alloc(2 * 1024 * 1024 + 1))
    const byName = Object.fromEntries((await scan()).skills.map((s) => [s.name, s]))
    expect(byName.many.blocked).toBe("too big")
    expect(byName.huge.blocked).toBe("too big")
  })

  it("blocks a skill with a credential in any file and never returns the value", async () => {
    const key = "sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUV"
    await put(".claude/skills/leaky/SKILL.md", `---\nname: leaky\ndescription: uses ${key}\n---\n`)
    await put(".claude/skills/leaky2/SKILL.md", skill("leaky2", "fine"))
    await put(".claude/skills/leaky2/ref/config.md", "password = hunter2hunter2")
    const result = await scan()
    const byName = Object.fromEntries(result.skills.map((s) => [s.name, s]))
    expect(byName.leaky.blocked).toBe("looks like it contains a password or key")
    expect(byName.leaky.description).toBe("")
    expect(byName.leaky2.blocked).toBe("looks like it contains a password or key")
    const json = JSON.stringify(result)
    expect(json).not.toContain(key)
    expect(json).not.toContain("hunter2")
  })

  it("blocks a name that could climb out of a folder", async () => {
    await put(".claude/skills/climber/SKILL.md", skill("../x", "bad"))
    const [s] = (await scan()).skills
    expect(s).toMatchObject({ name: "../x", blocked: "unsafe name" })
  })
})

describe("scanThisMac — tools", () => {
  const secret = "s3cr3t-VALUE-never-shown"
  it("classifies remote, keyed and stdio servers without carrying any secret value", async () => {
    await put(
      ".claude.json",
      JSON.stringify({
        mcpServers: {
          open: { type: "http", url: "https://mcp.example.com/mcp" },
          keyed: { type: "http", url: "https://keyed.example.com/mcp", headers: { Authorization: `Bearer ${secret}` } },
          local: { command: "npx", args: ["thing", `--token=${secret}`], env: { TOKEN: secret } },
        },
        projects: { "/some/repo": { mcpServers: { proj: { url: "https://proj.example.com/mcp?api_key=" + secret } } } },
      })
    )
    await put("Library/Application Support/Claude/claude_desktop_config.json", JSON.stringify({ mcpServers: { desk: { command: "node", args: ["x.js"] } } }))
    await put(".cursor/mcp.json", JSON.stringify({ mcpServers: { cur: { url: "http://insecure.example.com/mcp" } } }))
    await put(".gemini/settings.json", JSON.stringify({ theme: "x", mcpServers: { gem: { httpUrl: "https://gem.example.com/mcp" } } }))
    await put(
      ".codex/config.toml",
      [
        'model = "x"',
        "[mcp_servers.cx]",
        'url = "https://cx.example.com/mcp"',
        'bearer_token_env_var = "CX_TOKEN"',
        '[mcp_servers."plain"]',
        'url = "https://plain.example.com/mcp"',
        "[mcp_servers.cxlocal]",
        'command = "npx"',
        `args = ["-y", "x"]`,
        "[mcp_servers.cxlocal.env]",
        `API_KEY = "${secret}"`,
        "[other]",
        'url = "https://not-a-server.example.com"',
      ].join("\n")
    )

    const result = await scan()
    const byName = Object.fromEntries(result.mcp.map((m) => [m.name, m]))
    expect(Object.keys(byName).sort()).toEqual(["cur", "cx", "cxlocal", "desk", "gem", "keyed", "local", "open", "plain", "proj"])
    expect(byName.open).toMatchObject({ source: "Claude Code", kind: "remote", url: "https://mcp.example.com/mcp", needsKey: false, importable: true })
    expect(byName.keyed).toMatchObject({ kind: "remote", needsKey: true, importable: true })
    expect(byName.local).toMatchObject({ kind: "stdio", importable: false, reason: "not supported yet" })
    expect(byName.local.url).toBeUndefined()
    expect(byName.proj).toMatchObject({ url: "https://proj.example.com/mcp", needsKey: true, importable: true })
    expect(byName.desk).toMatchObject({ source: "Claude Desktop", kind: "stdio", importable: false })
    expect(byName.cur).toMatchObject({ source: "Cursor", kind: "remote", importable: false })
    expect(byName.gem).toMatchObject({ source: "Gemini", url: "https://gem.example.com/mcp", needsKey: false, importable: true })
    expect(byName.cx).toMatchObject({ source: "Codex", needsKey: true, importable: true })
    expect(byName.plain).toMatchObject({ source: "Codex", needsKey: false, importable: true })
    expect(byName.cxlocal).toMatchObject({ source: "Codex", kind: "stdio", needsKey: true, importable: false })

    const json = JSON.stringify(result)
    expect(json).not.toContain(secret)
    expect(json).not.toContain("CX_TOKEN")
    expect(json).not.toContain("not-a-server")
    expect(result.sources).toContainEqual({ label: "Claude Code", skills: 0, tools: 4 })
  })

  it("respects CLAUDE_CONFIG_DIR for the Claude Code config", async () => {
    await put("cfg/.claude.json", JSON.stringify({ mcpServers: { moved: { url: "https://moved.example.com" } } }))
    await put(".claude.json", JSON.stringify({ mcpServers: { ignored: { url: "https://ignored.example.com" } } }))
    const result = await scanThisMac({ home, env: { CLAUDE_CONFIG_DIR: path.join(home, "cfg") } })
    expect(result.mcp.map((m) => m.name)).toEqual(["moved"])
  })

  it("treats empty and garbage configs as nothing, and never throws", async () => {
    await put(".claude.json", "")
    await put(".cursor/mcp.json", "{not json")
    await put(".gemini/settings.json", JSON.stringify({ mcpServers: "nope" }))
    await put(".codex/config.toml", "\u0000\u0001 [[[ garbage = = ")
    await put("Library/Application Support/Claude/claude_desktop_config.json", JSON.stringify([1, 2]))
    expect(await scan()).toEqual({ skills: [], mcp: [], sources: [] })
  })

  it("returns nothing for a home that does not exist", async () => {
    expect(await scanThisMac({ home: path.join(home, "missing"), env: {} })).toEqual({ skills: [], mcp: [], sources: [] })
  })
})
