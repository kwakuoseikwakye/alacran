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
    await put(".gemini/config/skills/agy-one/SKILL.md", skill("agy-one", "Antigravity"))

    const result = await scan()
    const byName = Object.fromEntries(result.skills.map((s) => [s.name, s]))
    expect(Object.keys(byName).sort()).toEqual(["agy-one", "coder", "kc-one", "kimi-one", "kiro-one", "review", "shared", "syncer", "writer"])
    expect(byName.writer).toMatchObject({ description: "Writes copy", source: "Claude", files: 2 })
    expect(byName.writer.blocked).toBeUndefined()
    expect(byName.writer.path).toBe(path.join(home, ".claude/skills/writer"))
    expect(byName.syncer.source).toBe("Claude (synced)")
    expect(byName.review).toMatchObject({ description: "Review a pull request", source: "Codex", files: 1 })
    expect(byName["kc-one"]).toMatchObject({ description: "", source: "Kimi Code" })
    expect(result.sources.map((s) => s.label)).toEqual(["Claude", "Claude (synced)", "Codex", "Shared agent skills", "Kiro", "Kimi", "Kimi Code", "Antigravity"])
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
    // The shape `agy mcp add` writes (measured on 1.5.26).
    await put(
      ".gemini/config/mcp_config.json",
      JSON.stringify({ mcpServers: { agyweb: { disabled: false, serverUrl: "https://agy.example.com/mcp" }, agylocal: { command: "npx", args: ["-y", "x"], disabled: false, env: { K: secret } } } })
    )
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
    expect(Object.keys(byName).sort()).toEqual(["agylocal", "agyweb", "cur", "cx", "cxlocal", "desk", "gem", "keyed", "local", "open", "plain", "proj"])
    expect(byName.open).toMatchObject({ source: "Claude Code", kind: "remote", url: "https://mcp.example.com/mcp", needsKey: false, importable: true })
    expect(byName.keyed).toMatchObject({ kind: "remote", needsKey: true, importable: true })
    expect(byName.local).toMatchObject({ kind: "stdio", importable: false, reason: "not supported yet" })
    expect(byName.local.url).toBeUndefined()
    expect(byName.proj).toMatchObject({ url: "https://proj.example.com/mcp", needsKey: true, importable: true })
    expect(byName.desk).toMatchObject({ source: "Claude Desktop", kind: "stdio", importable: false })
    expect(byName.cur).toMatchObject({ source: "Cursor", kind: "remote", importable: false })
    expect(byName.gem).toMatchObject({ source: "Gemini", url: "https://gem.example.com/mcp", needsKey: false, importable: true })
    expect(byName.agyweb).toMatchObject({ source: "Antigravity", kind: "remote", url: "https://agy.example.com/mcp", needsKey: false, importable: true })
    expect(byName.agylocal).toMatchObject({ source: "Antigravity", kind: "stdio", needsKey: true, importable: false })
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

describe("scanThisMac — fix round 1", () => {
  it("never keeps a key from an address's path, userinfo or an unknown query key", async () => {
    const pathKey = "sk-ABCDEFGHIJKLMNOPQRSTUVWX"
    const query = "abc123def456ghi789"
    await put(
      ".cursor/mcp.json",
      JSON.stringify({
        mcpServers: {
          inpath: { url: `https://mcp.x.com/${pathKey}/mcp` },
          userinfo: { url: "https://user:pw-hunter22@host.example.com/mcp" },
          oddquery: { url: `https://q.example.com/mcp?k=${query}` },
        },
      })
    )
    const result = await scan()
    const byName = Object.fromEntries(result.mcp.map((m) => [m.name, m]))
    expect(byName.inpath).toMatchObject({ importable: false, needsKey: true, reason: "The address itself contains a key" })
    expect(byName.inpath.url).toBeUndefined()
    expect(byName.userinfo).toMatchObject({ url: "https://host.example.com/mcp", needsKey: true, importable: true })
    expect(byName.oddquery).toMatchObject({ url: "https://q.example.com/mcp", needsKey: true, importable: true })
    const json = JSON.stringify(result)
    for (const v of [pathKey, "pw-hunter22", "user:", query]) expect(json).not.toContain(v)
  })

  it("hides a server whose name looks like a key", async () => {
    const key = "ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ"
    await put(".cursor/mcp.json", JSON.stringify({ mcpServers: { [key]: { url: "https://a.example.com" } } }))
    const result = await scan()
    expect(result.mcp[0]).toMatchObject({ name: "(hidden)", importable: false })
    expect(JSON.stringify(result)).not.toContain(key)
  })

  it("ends a Codex table at any [ line, [[array]] or commented header", async () => {
    await put(
      ".codex/config.toml",
      [
        "[mcp_servers.a]",
        'command = "npx"',
        "[[profiles]]",
        'url = "https://leak-one.example.com"',
        "[mcp_servers.b]",
        'command = "npx"',
        "[other] # note",
        'url = "https://leak-two.example.com"',
        "[mcp_servers.c] # a comment",
        'url = "https://c.example.com"',
      ].join("\n")
    )
    const result = await scan()
    const byName = Object.fromEntries(result.mcp.map((m) => [m.name, m]))
    expect(byName.a.kind).toBe("stdio")
    expect(byName.b.kind).toBe("stdio")
    expect(byName.c).toMatchObject({ kind: "remote", url: "https://c.example.com/" })
    expect(JSON.stringify(result)).not.toContain("leak-")
  })

  it("counts dotted and quoted secret keys in TOML and bearer/http_headers/oauth in JSON", async () => {
    await put(
      ".codex/config.toml",
      [
        "[mcp_servers.dotted]",
        'url = "https://d.example.com"',
        'env.API_KEY = "zzz-value-1"',
        "[mcp_servers.hdr]",
        'url = "https://h.example.com"',
        'http_headers.Authorization = "zzz-value-2"',
        "[mcp_servers.quoted]",
        'url = "https://q.example.com"',
        '"bearer_token_env_var" = "ZZZ_VAR"',
      ].join("\n")
    )
    await put(
      ".gemini/settings.json",
      JSON.stringify({
        mcpServers: {
          bearer: { url: "https://b.example.com", bearer_token_env_var: "ZZZ_VAR2" },
          hh: { url: "https://hh.example.com", http_headers: { X: "zzz-value-3" } },
          oa: { httpUrl: "https://o.example.com", oauth: { clientSecret: "zzz-value-4" } },
          ap: { httpUrl: "https://p.example.com", authProviderType: "google_credentials" },
        },
      })
    )
    const result = await scan()
    for (const m of result.mcp) expect(m.needsKey, m.name).toBe(true)
    expect(result.mcp).toHaveLength(7)
    expect(JSON.stringify(result)).not.toMatch(/zzz|ZZZ/)
  })

  it("blocks a key hidden behind NUL bytes in a binary file", async () => {
    await put(".claude/skills/bin/SKILL.md", skill("bin", "ok"))
    await put(".claude/skills/bin/data.bin", Buffer.concat([Buffer.from([0, 0, 0]), Buffer.from("AKIAABCDEFGHIJKLMNOP"), Buffer.from([0])]))
    const [s] = (await scan()).skills
    expect(s.blocked).toBe("looks like it contains a password or key")
  })

  it("skips a symlinked synced bucket", async () => {
    await mkdir(path.join(outside, "bucket/evil"), { recursive: true })
    await writeFile(path.join(outside, "bucket/evil/SKILL.md"), skill("evil", "x"))
    await mkdir(path.join(home, ".claude/skills/synced"), { recursive: true })
    await symlink(path.join(outside, "bucket"), path.join(home, ".claude/skills/synced/linked"))
    expect((await scan()).skills).toEqual([])
  })

  it("follows a symlinked source root one level", async () => {
    await mkdir(path.join(outside, "root/one"), { recursive: true })
    await writeFile(path.join(outside, "root/one/SKILL.md"), skill("one", "x"))
    await mkdir(path.join(home, ".agents"))
    await symlink(path.join(outside, "root"), path.join(home, ".agents/skills"))
    expect((await scan()).skills.map((s) => s.name)).toEqual(["one"])
  })

  it("lets a clean later copy win over a blocked first one", async () => {
    await put(".agents/skills/foo/SKILL.md", skill("foo", "the clean one"))
    await mkdir(path.join(home, ".claude/skills"), { recursive: true })
    await symlink(path.join(home, ".agents/skills/foo"), path.join(home, ".claude/skills/foo"))
    const { skills } = await scan()
    expect(skills).toHaveLength(1)
    expect(skills[0]).toMatchObject({ name: "foo", source: "Shared agent skills", description: "the clean one", alsoIn: ["Claude"] })
    expect(skills[0].blocked).toBeUndefined()
  })

  it("keys duplicates on the frontmatter name even when a copy is blocked", async () => {
    await put(".claude/skills/folder-a/SKILL.md", skill("same", "big one"))
    await put(".claude/skills/folder-a/blob.bin", Buffer.alloc(MAX + 1))
    await put(".codex/skills/folder-b/SKILL.md", skill("same", "small one"))
    const { skills } = await scan()
    expect(skills).toHaveLength(1)
    expect(skills[0]).toMatchObject({ source: "Codex", description: "small one", alsoIn: ["Claude"] })
  })

  it("caps a description at 300 characters", async () => {
    await put(".claude/skills/long/SKILL.md", skill("long", "x".repeat(1000)))
    expect((await scan()).skills[0].description).toHaveLength(300)
  })

  it("never throws, even when a seam throws synchronously", async () => {
    const boom = () => {
      throw new Error("boom")
    }
    expect(await scanThisMac({ home, env: {}, readdir: boom, lstat: boom, readFile: boom })).toEqual({ skills: [], mcp: [], sources: [] })
  })
})
const MAX = 2 * 1024 * 1024

describe("scanThisMac — fix round 2", () => {
  it("catches a key hidden behind a broken escape, and an uppercase key in a subdomain", async () => {
    await put(
      ".cursor/mcp.json",
      JSON.stringify({
        mcpServers: {
          broken: { url: "https://x.com/%zz/%73k-ABCDEFGHIJKLMNOPQRSTUVWX/mcp" },
          sub: { url: "https://AKIAABCDEFGHIJKLMNOP.example.com/mcp" },
        },
      })
    )
    const result = await scan()
    const byName = Object.fromEntries(result.mcp.map((m) => [m.name, m]))
    for (const n of ["broken", "sub"]) {
      expect(byName[n], n).toMatchObject({ importable: false, needsKey: true, reason: "The address itself contains a key" })
      expect(byName[n].url).toBeUndefined()
    }
    const json = JSON.stringify(result).toLowerCase()
    expect(json).not.toContain("abcdefghijklmnopqrstuvwx")
    expect(json).not.toContain("akiaabcdefghijklmnop")
  })

  it("hides a skill whose frontmatter name and folder name both look like keys", async () => {
    const folder = "ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ"
    const fmName = "sk-ABCDEFGHIJKLMNOPQRSTUVWX"
    await put(`.claude/skills/${folder}/SKILL.md`, skill(fmName, "x"))
    await put(`.codex/skills/${folder}2/SKILL.md`, skill("plain", "y"))
    const result = await scan()
    const hidden = result.skills.filter((s) => s.name === "(hidden)")
    expect(hidden).toHaveLength(2) // the folder name alone is enough to hide the second one
    for (const s of hidden) {
      expect(s.blocked).toBe("unsafe name")
      expect(s.path).toBeUndefined()
      expect(s.description).toBe("")
    }
    const json = JSON.stringify(result)
    expect(json).not.toContain(folder)
    expect(json).not.toContain(fmName)
  })
})

describe("scanThisMac — fix round 3", () => {
  const UNUSUAL = "This address looks unusual, so Alacrán won't copy it. Add it by hand in Connected tools."
  it("refuses any address that is not plain, and still imports a normal one", async () => {
    await put(
      ".cursor/mcp.json",
      JSON.stringify({
        mcpServers: {
          double: { url: "https://x.com/%2573k-ABCDEFGHIJKLMNOPQRSTUVWX/mcp" },
          mixed: { url: "https://x.com/%25%37%33k-ABCDEFGHIJKLMNOPQRSTUVWX/mcp" },
          fullwidth: { url: "https://ＡＫＩＡＢＣＤＥＦＧＨＩＪＫＬＭＮＯＰ.example.com/mcp" },
          tab: { url: "https://AKIA\tBCDEFGHIJKLMNOP.example.com/mcp" },
          normal: { url: "https://mcp.normal-example.com:8443/v1/mcp" },
        },
      })
    )
    const result = await scan()
    const byName = Object.fromEntries(result.mcp.map((m) => [m.name, m]))
    for (const n of ["double", "mixed", "fullwidth", "tab"]) {
      expect(byName[n], n).toMatchObject({ kind: "remote", importable: false, reason: UNUSUAL })
      expect(byName[n].url, n).toBeUndefined()
    }
    expect(byName.normal).toMatchObject({ url: "https://mcp.normal-example.com:8443/v1/mcp", importable: true, needsKey: false })
    const json = JSON.stringify(result)
    for (const v of ["ABCDEFGHIJKLMNOPQRSTUVWX", "ＡＫＩＡ", "BCDEFGHIJKLMNOP", "akia"]) expect(json, v).not.toContain(v)
  })
})
