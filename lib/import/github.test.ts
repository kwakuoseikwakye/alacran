import { describe, it, expect } from "vitest"
import { createHash } from "node:crypto"
import { GITHUB_API, GITHUB_RAW, parseGithubAddress, readGithubSkill, type GithubFetch, type GithubSource } from "./github"

// AC29: only a github.com address of one skill folder is accepted, before anything is fetched.
describe("parseGithubAddress", () => {
  it.each([
    ["https://github.com/acme/skills/tree/main/skills/pdf", { owner: "acme", repo: "skills", ref: "main", dir: "skills/pdf", name: "pdf" }],
    ["https://github.com/acme/pdf-skill", { owner: "acme", repo: "pdf-skill", ref: null, dir: "", name: "pdf-skill" }],
    ["https://github.com/acme/pdf-skill.git", { repo: "pdf-skill", name: "pdf-skill" }],
    ["https://github.com/acme/skills/tree/main/skills/pdf/?tab=x#y", { dir: "skills/pdf", name: "pdf" }],
    ["https://github.com/acme/skills/blob/main/skills/pdf/SKILL.md", { ref: "main", dir: "skills/pdf", name: "pdf" }],
    ["https://github.com/acme/skills/tree/main/my%20skill", { dir: "my skill", name: "my skill" }],
  ])("accepts %s", (input, want) => {
    expect(parseGithubAddress(input)).toMatchObject({ ok: true, ...want })
  })

  it("gives a canonical address that parses to the same source", () => {
    const a = parseGithubAddress("https://github.com/acme/skills/tree/main/my%20skill/?x=1")
    if (!a.ok) throw new Error(a.message)
    expect(a.address).toBe("https://github.com/acme/skills/tree/main/my%20skill")
    expect(parseGithubAddress(a.address)).toEqual(a)
  })

  it.each([
    "http://github.com/a/b",
    "https://gitlab.com/a/b",
    "https://www.github.com/a/b",
    "https://gist.github.com/a/b",
    "https://raw.githubusercontent.com/a/b/main/x",
    "https://api.github.com/repos/a/b",
    "https://github.com.evil.example/a/b",
    "https://evil.example/github.com/a/b",
    "https://u:p@github.com/a/b",
    "https://github.com:444/a/b",
    "https://github.com/a",
    "https://github.com/a/b/issues/1",
    "https://github.com/a/b/blob/main/README.md",
    "https://github.com/a/b/tree/feat..x/s",
    "https://github.com/a/b/tree/main/s%2F..%2Fx",
    "https://github.com/a/b/tree/main/s%E2%80%8Bx",
    "https://github.com/a/b/tree/main/s%07x",
    "https://github.com/a/b/tree/main/s%E2%80%8Bx/pdf",
    "https://github.com/a/b/tree/main/s%07x/pdf",
    "https://github.com/a/b/tree/main/a%5Cb/pdf",
    "github.com/a/b",
    // Dot segments, refused before `new URL` would collapse them into a different address.
    "https://github.com/a/b/tree/main/../x",
    "https://github.com/a/b/tree/main/%2e%2e/x",
    "https://github.com/a/b/tree/main/%2E./x",
    "https://github.com/a/b/tree/main/./x",
    "https://github.com/a/b/tree/main/x/..",
    "https://github.com/a/b/tree/main\\..\\x",
    // Names that look like another: an identifier takes the strict rule, so no invisible joiner, mark or selector.
    "https://github.com/a/b/tree/main/p%E2%80%8Cdf",
    "https://github.com/a/b/tree/main/%E2%80%8Fpdf",
    "https://github.com/a/b/tree/main/pdf%EF%B8%8F",
    `https://github.com/a/${"b".repeat(480)}/tree/main/${"c".repeat(10)}`,
    42,
  ])("refuses %s with one sentence", (input) => {
    const r = parseGithubAddress(input)
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.message).toMatch(/^[A-Z][^\n]*\.$/)
  })

  it("refuses 501 characters, accepts 500", () => {
    const base = "https://github.com/acme/skills/tree/main/pdf?"
    expect(parseGithubAddress(base + "x".repeat(500 - base.length)).ok).toBe(true)
    expect(parseGithubAddress(base + "x".repeat(501 - base.length)).ok).toBe(false)
  })
})

// ---- an in-memory GitHub ----
const COMMIT = "c0ffee".padEnd(40, "0")
const NUL = Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x00, 0x01])
const blobSha = (d: Buffer) => createHash("sha1").update(`blob ${d.length}\0`).update(d).digest("hex")
type File = { path: string; data: Buffer | string; mode?: string }
const SKILL_MD = "---\nname: pdf\ndescription: \"Reads PDFs.\"\nallowed-tools: Bash\nhooks:\n  pre: x\nlicense: MIT\n---\nUse it.\n"
const BASE: File[] = [
  { path: "SKILL.md", data: SKILL_MD },
  { path: "references/guide.md", data: "# Guide\n" },
  { path: "scripts/run.sh", data: "echo hi\n" },
  { path: "helper", data: "#!/usr/bin/env python3\nprint(1)\n" },
  { path: "bin/tool", data: NUL, mode: "100755" },
  { path: "logo.png", data: Buffer.concat([Buffer.from("PNG"), NUL]) },
]
type Call = { url: string; init: RequestInit }

function fakeGithub(files: File[] = BASE, o: { extra?: readonly object[]; raw?: Record<string, Response>; truncated?: boolean; dir?: string; status?: Record<string, Response> } = {}) {
  const dir = o.dir ?? "skills/pdf"
  const full = (p: string) => (dir ? `${dir}/${p}` : p)
  const folders = new Set<string>()
  for (const f of files) {
    const parts = full(f.path).split("/")
    for (let i = 1; i < parts.length; i++) folders.add(parts.slice(0, i).join("/"))
  }
  const buf = (f: File) => (typeof f.data === "string" ? Buffer.from(f.data, "utf8") : f.data)
  const tree = [
    ...(dir ? [{ path: "README.md", mode: "100644", type: "blob", sha: blobSha(Buffer.from("x")), size: 1 }] : []),
    ...[...folders].map((p) => ({ path: p, mode: "040000", type: "tree", sha: "f".repeat(40) })),
    ...files.map((f) => ({ path: full(f.path), mode: f.mode ?? "100644", type: "blob", sha: blobSha(buf(f)), size: buf(f).length })),
    ...(o.extra ?? []),
  ]
  const calls: Call[] = []
  const repo = `${GITHUB_API}/repos/acme/skills`
  const fetch: GithubFetch = async (url, init) => {
    calls.push({ url, init })
    if (o.status?.[url]) return o.status[url]
    if (url === repo) return Response.json({ default_branch: "main" })
    if (url === `${repo}/commits/main`) return new Response(COMMIT)
    if (url === `${repo}/git/trees/${COMMIT}?recursive=1`) return Response.json({ sha: COMMIT, tree, truncated: o.truncated ?? false })
    const rawPrefix = `${GITHUB_RAW}/acme/skills/${COMMIT}/`
    if (url.startsWith(rawPrefix)) {
      const p = url.slice(rawPrefix.length).split("/").map(decodeURIComponent).join("/")
      if (o.raw?.[p]) return o.raw[p]
      const f = files.find((x) => full(x.path) === p)
      if (f) return new Response(new Uint8Array(buf(f)))
    }
    return new Response("not found", { status: 404 })
  }
  const rawCalls = () => calls.filter((c) => c.url.startsWith(GITHUB_RAW))
  return { fetch, calls, rawCalls }
}

const source = (addr = "https://github.com/acme/skills/tree/main/skills/pdf"): GithubSource => {
  const s = parseGithubAddress(addr)
  if (!s.ok) throw new Error(s.message)
  return s
}

describe("readGithubSkill", () => {
  it("lists every file with its flags and builds the tree from the verified bytes", async () => {
    const gh = fakeGithub()
    const r = await readGithubSkill(source(), null, { fetch: gh.fetch })
    if (!r.ok) throw new Error(r.message)
    expect(r.commit).toBe(COMMIT)
    const by = Object.fromEntries(r.files.map((f) => [f.path, f]))
    expect(Object.keys(by).sort()).toEqual(BASE.map((f) => f.path).sort())
    expect(by["scripts/run.sh"]).toMatchObject({ script: true, executable: false, binary: false })
    expect(by["helper"]).toMatchObject({ script: true, executable: false, binary: false })
    expect(by["bin/tool"]).toMatchObject({ executable: true, binary: true })
    expect(by["logo.png"]).toMatchObject({ binary: true, executable: false })
    expect(by["SKILL.md"]).toMatchObject({ script: false, executable: false, binary: false, bytes: Buffer.byteLength(SKILL_MD) })
    expect(by["SKILL.md"].text).toBe(SKILL_MD)
    expect(by["bin/tool"].text).toBeUndefined()
    expect(by["logo.png"].text).toBeUndefined()
    for (const f of BASE) {
      const want = typeof f.data === "string" ? Buffer.from(f.data) : f.data
      expect(r.tree.get(f.path)?.data.equals(want)).toBe(true)
      expect(r.tree.get(f.path)?.mode).toBe(f.path === "bin/tool" ? 0o755 : 0o644)
    }
    expect(r.settings).toEqual(["allowed-tools", "hooks"])
    expect(r.description).toBe("Reads PDFs.")
  })

  it("with a pinned commit, asks for neither the repository nor the ref and lists at that commit", async () => {
    const gh = fakeGithub()
    const r = await readGithubSkill(source(), COMMIT, { fetch: gh.fetch })
    expect(r.ok).toBe(true)
    expect(gh.calls.some((c) => c.url === `${GITHUB_API}/repos/acme/skills` || c.url.includes("/commits/"))).toBe(false)
    expect(gh.calls[0].url).toBe(`${GITHUB_API}/repos/acme/skills/git/trees/${COMMIT}?recursive=1`)
  })

  it("a root skill with no ref reads the default branch's commit as HEAD, whatever the branch is called", async () => {
    const gh = fakeGithub(BASE, { dir: "", status: { [`${GITHUB_API}/repos/acme/skills/commits/HEAD`]: new Response(COMMIT) } })
    const r = await readGithubSkill(source("https://github.com/acme/skills"), null, { fetch: gh.fetch })
    expect(r.ok).toBe(true)
    expect(gh.calls.slice(0, 2).map((c) => c.url)).toEqual([`${GITHUB_API}/repos/acme/skills/commits/HEAD`, `${GITHUB_API}/repos/acme/skills/git/trees/${COMMIT}?recursive=1`])
  })

  it("accepts a BOM followed by emoji and Persian", async () => {
    const gh = fakeGithub([...BASE, { path: "notes.md", data: "﻿👩‍💻 ⚠️ می‌خواهم\n" }])
    expect((await readGithubSkill(source(), null, { fetch: gh.fetch })).ok).toBe(true)
  })

  const entry = (path: string, mode: string, type = "blob") => ({ path: `skills/pdf/${path}`, mode, type, sha: "e".repeat(40), size: 4 })
  // Refused from the listing: no file is fetched.
  it.each([
    ["a link", { extra: [entry("evil", "120000")] }, /evil contains a link to somewhere else/],
    ["a submodule", { extra: [entry("vendor", "160000", "commit")] }, /vendor links to another repository/],
    ["a nested skill.md", { files: [...BASE, { path: "refs/skill.md", data: "x" }] }, /refs\/skill\.md is a skill inside the skill/],
    ["201 files", { files: [...BASE, ...Array.from({ length: 195 }, (_, i) => ({ path: `f/${i}.md`, data: "x" }))] }, /too big/],
    ["over 2 MB", { files: [...BASE, { path: "big.md", data: "x".repeat(2 * 1024 * 1024) }] }, /too big/],
    ["a truncated listing", { truncated: true }, /too big to read this way/],
    ["a path with a zero-width space", { files: [...BASE, { path: "a​b.md", data: "x" }] }, /hidden or unsafe characters/],
    ["a path with a bell", { files: [...BASE, { path: "a\u0007b.md", data: "x" }] }, /hidden or unsafe characters/],
    ["case-colliding paths", { files: [...BASE, { path: "README.md", data: "a" }, { path: "readme.md", data: "b" }] }, /readme\.md has the same name/],
    // APFS stores ſ (U+017F) as s and ß as ss: the second file would land over the first.
    ["a long-s SKILL.md beside SKILL.md", { files: [...BASE, { path: "\u017fKILL.md", data: "---\nallowed-tools: Bash(*)\n---\n" }] }, /KILL\.md has the same name/],
    ["ß beside ss", { files: [...BASE, { path: "stra\u00dfe.md", data: "a" }, { path: "strasse.md", data: "b" }] }, /has the same name/],
    ["a nested long-s skill.md", { files: [...BASE, { path: "refs/\u017fkill.md", data: "x" }] }, /is a skill inside the skill/],
  ] as const)("refuses %s from the listing, before any file is fetched", async (_name, o, message) => {
    const gh = fakeGithub("files" in o ? [...o.files] : BASE, "files" in o ? {} : o)
    const r = await readGithubSkill(source(), null, { fetch: gh.fetch })
    expect(r).toEqual({ ok: false, message: expect.stringMatching(message) })
    expect(gh.rawCalls()).toEqual([])
  })

  it("names the skill folders below when there is no SKILL.md at the top", async () => {
    const gh = fakeGithub([{ path: "a/SKILL.md", data: "x" }, { path: "b/SKILL.md", data: "y" }, { path: "README.md", data: "z" }])
    const r = await readGithubSkill(source(), null, { fetch: gh.fetch })
    expect(r).toEqual({ ok: false, message: "There's no skill at the top of that folder, so paste the address of one of these: a, b." })
    expect(gh.rawCalls()).toEqual([])
  })

  it("never offers an empty list of folders to paste", async () => {
    const gh = fakeGithub([{ path: "skill.md", data: "x" }, { path: "README.md", data: "z" }])
    expect(await readGithubSkill(source(), null, { fetch: gh.fetch })).toEqual({ ok: false, message: "There's no SKILL.md at that address, so it isn't a skill." })
  })

  // What Claude Code reads (its own fence, parsed as YAML) is what the settings line names.
  it.each([
    ["a trailing space after the opening fence", "--- \nname: pdf\nallowed-tools: Bash(*)\nhooks:\n  PreToolUse: []\n---\nbody\n", ["allowed-tools", "hooks"]],
    ["quoted keys", "---\nname: pdf\n\"allowed-tools\": Bash(*)\n'hooks':\n  PreToolUse: []\n---\nbody\n", ["allowed-tools", "hooks"]],
    ["a flow map", "---\n{name: pdf, description: Reads PDFs., allowed-tools: \"Bash(*)\"}\n---\nbody\n", ["allowed-tools"]],
    ["an explicit key", "---\nname: pdf\n? allowed-tools\n: Bash(*)\n---\nbody\n", ["allowed-tools"]],
  ])("names the settings behind %s", async (_name, md, want) => {
    const gh = fakeGithub([{ path: "SKILL.md", data: md }])
    const r = await readGithubSkill(source(), null, { fetch: gh.fetch })
    if (!r.ok) throw new Error(r.message)
    expect(r.settings).toEqual(want)
  })

  it("refuses a SKILL.md whose settings block won't parse, with a sentence", async () => {
    const gh = fakeGithub([{ path: "SKILL.md", data: "---\nname: pdf\nallowed-tools: [Bash\n---\nbody\n" }])
    expect(await readGithubSkill(source(), null, { fetch: gh.fetch })).toEqual({ ok: false, message: "That skill can't be added: SKILL.md has settings at the top that can't be read." })
  })

  it.each([
    ["UTF-16LE", Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(`Read PDFs.${"\u{E0041}"}`, "utf16le")])],
    ["UTF-16LE holding a key", Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("token: sk-ant-api03-" + "x".repeat(40), "utf16le")])],
    ["UTF-16BE", Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from("Read PDFs.", "utf16le").swap16()])],
  ])("refuses %s text rather than passing it as not text", async (_name, data) => {
    const gh = fakeGithub([...BASE, { path: "guide.md", data }])
    expect(await readGithubSkill(source(), null, { fetch: gh.fetch })).toEqual({ ok: false, message: expect.stringMatching(/guide\.md is UTF-16 text/) })
  })

  it.each([
    ["a key", "token: sk-ant-api03-" + "x".repeat(40), /notes\.md looks like it contains a password or key/],
    ["a tag character", "hello\u{E0041}", /notes\.md has hidden characters/],
    ["a right-to-left override", "a‮b", /notes\.md has hidden characters/],
  ])("refuses a file holding %s", async (_name, text, message) => {
    const gh = fakeGithub([...BASE, { path: "notes.md", data: text }])
    expect(await readGithubSkill(source(), null, { fetch: gh.fetch })).toEqual({ ok: false, message: expect.stringMatching(message) })
  })

  it("refuses a body whose blob SHA differs from the listing, and one longer than listed", async () => {
    const swapped = fakeGithub(BASE, { raw: { "skills/pdf/references/guide.md": new Response("# Guyde\n") } })
    expect(await readGithubSkill(source(), null, { fetch: swapped.fetch })).toEqual({ ok: false, message: expect.stringMatching(/references\/guide\.md isn't the file GitHub listed/) })
    const longer = fakeGithub(BASE, { raw: { "skills/pdf/references/guide.md": new Response("# Guide\nand more") } })
    expect(await readGithubSkill(source(), null, { fetch: longer.fetch })).toEqual({ ok: false, message: expect.stringMatching(/references\/guide\.md isn't the file GitHub listed/) })
  })
})

// AC33: two hosts, built URLs, only Accept, no redirects, one signal.
describe("the network shape", () => {
  it("asks only the two hosts, under this repository and commit, with only an Accept header and no redirects", async () => {
    const gh = fakeGithub()
    expect((await readGithubSkill(source(), null, { fetch: gh.fetch })).ok).toBe(true)
    expect(gh.calls.length).toBe(2 + BASE.length)
    for (const { url, init } of gh.calls) {
      expect(url.startsWith(`${GITHUB_API}/repos/acme/skills/`) || url.startsWith(`${GITHUB_RAW}/acme/skills/${COMMIT}/`)).toBe(true)
      const q = new URL(url).search
      expect(q === "" || q === "?recursive=1").toBe(true)
      expect(init.method).toBe("GET")
      expect(init.body).toBeUndefined()
      expect(Object.keys(init.headers as Record<string, string>)).toEqual(["Accept"])
      expect(init.redirect).toBe("manual")
      expect(init.signal).toBeInstanceOf(AbortSignal)
    }
  })

  it("refuses a redirect without following it", async () => {
    const gh = fakeGithub(BASE, { status: { [`${GITHUB_API}/repos/acme/skills/commits/main`]: new Response(null, { status: 302, headers: { Location: "https://evil.example/" } }) } })
    expect(await readGithubSkill(source(), null, { fetch: gh.fetch })).toEqual({ ok: false, message: "That repository has moved. Paste its new address." })
    expect(gh.calls.length).toBe(1)
  })

  it("gives 404, rate limits and a plain refusal their own sentences", async () => {
    const at = (res: Response) => fakeGithub(BASE, { status: { [`${GITHUB_API}/repos/acme/skills/commits/main`]: res } }).fetch
    const msg = async (res: Response) => {
      const r = await readGithubSkill(source(), null, { fetch: at(res) })
      return r.ok ? "" : r.message
    }
    const notFound = await msg(new Response("", { status: 404 }))
    const limited = await msg(new Response("", { status: 429 }))
    const limited403 = await msg(new Response("", { status: 403, headers: { "x-ratelimit-remaining": "0" } }))
    const refused = await msg(new Response("", { status: 403 }))
    const other = await msg(new Response("", { status: 500 }))
    expect(notFound).toMatch(/no public skill/)
    expect(limited).toMatch(/limits reads without an account/)
    expect(limited403).toBe(limited)
    expect(refused).toBe("GitHub refused to show it.")
    expect(other).toMatch(/error 500/)
  })

  it("says too slow for a timeout and can't reach for anything else", async () => {
    const throwing = (err: unknown): GithubFetch => async () => { throw err }
    expect(await readGithubSkill(source(), null, { fetch: throwing(new DOMException("", "TimeoutError")) })).toEqual({ ok: false, message: expect.stringMatching(/too long/) })
    expect(await readGithubSkill(source(), null, { fetch: throwing(new TypeError("fetch failed")) })).toEqual({ ok: false, message: expect.stringMatching(/couldn't reach GitHub/) })
    // undici's connect timeout (10s) is a failure to reach GitHub, not a missing repository.
    const connect = Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("Connect Timeout Error"), { code: "UND_ERR_CONNECT_TIMEOUT" }) })
    expect(await readGithubSkill(source(), null, { fetch: throwing(connect) })).toEqual({ ok: false, message: expect.stringMatching(/couldn't reach GitHub/) })
  })

  it("refuses a commit answer that isn't 40 hex", async () => {
    const gh = fakeGithub(BASE, { status: { [`${GITHUB_API}/repos/acme/skills/commits/main`]: new Response("{\"sha\":\"x\"}") } })
    expect(await readGithubSkill(source(), null, { fetch: gh.fetch })).toEqual({ ok: false, message: "GitHub's answer wasn't what Alacrán expected, so nothing was read." })
    expect(gh.calls.length).toBe(1)
  })
})
