import { execFileSync } from "node:child_process"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, describe, expect, it } from "vitest"

// Companies live in ~/.alacran/companies since 1.0, so an uninstall or an
// `apt purge` that removes ~/.alacran wholesale deletes the user's repos. Both
// scripts are run for real here, against a fake HOME, never the real one.
const ROOT = path.resolve(__dirname, "..")
const dirs: string[] = []
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })))

function fakeHome(withCompany: boolean) {
  const base = mkdtempSync(path.join(tmpdir(), "uninstall-"))
  dirs.push(base)
  const home = path.join(base, "home")
  const data = path.join(home, ".alacran")
  mkdirSync(path.join(data, "chats"), { recursive: true })
  writeFileSync(path.join(data, "companies.json"), "[]")
  if (withCompany) {
    mkdirSync(path.join(data, "companies", "acme", ".git"), { recursive: true })
    writeFileSync(path.join(data, "companies", "acme", "AGENTS.md"), "mine")
  }
  return { base, home, data }
}

// The real script, with /Applications pointed into the temp dir so a test can
// never remove the machine's real app bundle.
function runMac(base: string, home: string) {
  const script = readFileSync(path.join(ROOT, "scripts/uninstall-macos.sh"), "utf-8").replaceAll(
    "/Applications/",
    `${base}/Applications/`
  )
  const file = path.join(base, "uninstall.sh")
  writeFileSync(file, script)
  return execFileSync("bash", [file], { env: { NODE_ENV: "test", PATH: process.env.PATH, HOME: home }, input: "y\n", encoding: "utf-8" })
}

// The postrm heredoc from package-linux.sh, with a getent shim for the fake user.
function runPurge(base: string, home: string) {
  const src = readFileSync(path.join(ROOT, "scripts/package-linux.sh"), "utf-8")
  const body = src.split("<<'POSTRM'\n")[1].split("\nPOSTRM\n")[0]
  const file = path.join(base, "postrm")
  writeFileSync(file, body)
  const bin = path.join(base, "bin")
  mkdirSync(bin)
  writeFileSync(path.join(bin, "getent"), `#!/bin/sh\necho "u:x:1:1::${home}:/bin/sh"\n`)
  chmodSync(path.join(bin, "getent"), 0o755)
  return execFileSync("bash", [file, "purge"], {
    env: { NODE_ENV: "test", PATH: `${bin}:${process.env.PATH}`, SUDO_USER: "u" },
    encoding: "utf-8",
  })
}

describe.each([
  ["macOS uninstall", runMac],
  ["Linux purge", runPurge],
])("%s", (_name, run) => {
  it("keeps ~/.alacran/companies, removes the rest, and says where the companies are", () => {
    const { base, home, data } = fakeHome(true)
    const out = run(base, home)
    expect(readFileSync(path.join(data, "companies", "acme", "AGENTS.md"), "utf-8")).toBe("mine")
    expect(existsSync(path.join(data, "companies", "acme", ".git"))).toBe(true)
    expect(existsSync(path.join(data, "companies.json"))).toBe(false)
    expect(existsSync(path.join(data, "chats"))).toBe(false)
    expect(out).toContain(path.join(data, "companies"))
    expect(out).toMatch(/kept/i)
  })

  it("removes ~/.alacran entirely when there are no companies in it", () => {
    const { base, home, data } = fakeHome(false)
    mkdirSync(path.join(data, "companies"))
    run(base, home)
    expect(existsSync(data)).toBe(false)
  })
})
