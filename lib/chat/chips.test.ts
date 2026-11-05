import { describe, it, expect } from "vitest"
import { resolveSourceChips } from "./chips"
import { chipLabel } from "./thread"

const COMMITTED: Record<string, string> = {
  "docs/decisions/2026-10-12-pricing.md": "# Pricing\n\nWe charge per tier.\n",
  "notes/company/plans/menu.md": "---\ncreated: 2026-09-01\n---\n# Autumn menu\n\nSoups.\n",
}

function git() {
  const calls: string[][] = []
  const execFile = async (_cmd: string, args: string[]) => {
    calls.push(args)
    const rel = (args[args.indexOf("show") + 1] ?? "").replace(/^HEAD:\.\//, "")
    if (rel in COMMITTED) return { stdout: COMMITTED[rel], stderr: "" }
    throw new Error("fatal: path does not exist in HEAD")
  }
  return { calls, execFile }
}

describe("resolveSourceChips (AC25)", () => {
  it("a committed file becomes a chip with a human name and its date", async () => {
    const { execFile, calls } = git()
    const chips = await resolveSourceChips("/co", ["docs/decisions/2026-10-12-pricing.md", "notes/company/plans/menu.md"], execFile)
    expect(chips).toEqual([
      { path: "docs/decisions/2026-10-12-pricing.md", name: "Pricing decision", date: "2026-10-12" },
      { path: "notes/company/plans/menu.md", name: "Autumn menu", date: "2026-09-01" },
    ])
    expect(chipLabel(chips[0], new Date("2026-11-05T12:00:00Z"))).toBe("Pricing decision · 12 Oct")
    // The brain viewer's exact argv, so a chip never offers a file the viewer then refuses.
    expect(calls[0]).toEqual(["--no-optional-locks", "--literal-pathspecs", "-C", "/co", "show", "HEAD:./docs/decisions/2026-10-12-pricing.md", "--"])
  })

  it("a missing, outside or non-memory path gets no chip, and the unsafe ones never reach git", async () => {
    const { execFile, calls } = git()
    expect(await resolveSourceChips("/co", ["notes/missing.md", "../x", "/etc/passwd", "src/a.ts", "-rf"], execFile)).toEqual([])
    expect(calls).toHaveLength(1)
    expect(calls[0]).toContain("HEAD:./notes/missing.md")
  })

  it("keeps at most six, once each", async () => {
    const { execFile, calls } = git()
    await resolveSourceChips("/co", Array.from({ length: 9 }, (_, i) => `notes/n${i}.md`).concat("notes/n0.md"), execFile)
    expect(calls).toHaveLength(6)
  })
})
