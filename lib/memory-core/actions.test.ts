import { describe, it, expect, vi, afterAll, beforeAll } from "vitest"
import { mkdirSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"

// The public actions take no seams (zero-extra-parameter rule), so the data folder,
// the registry and git are pointed at a throwaway folder here instead.
const t = vi.hoisted(() => ({ dir: `alacran-actions-${process.pid}-${Math.random().toString(36).slice(2)}`, git: [] as string[][] }))
const base = path.join(os.tmpdir(), t.dir)
const root = path.join(base, "acme")
vi.mock("@/lib/data-dir", async () => {
  const p = await import("node:path")
  const o = await import("node:os")
  const dataPath = (...s: string[]) => p.join(o.tmpdir(), t.dir, "data", ...s)
  return { DATA_DIR: dataPath(), dataPath }
})
vi.mock("@/lib/get-effective-agents", async () => {
  const p = await import("node:path")
  const o = await import("node:os")
  return { getEffectiveAgents: async () => [{ id: "acme", name: "Acme", rootPath: p.join(o.tmpdir(), t.dir, "acme"), kind: "command-set" }] }
})
vi.mock("@/lib/default-exec-file", () => ({
  defaultExecFile: async (_cmd: string, args: string[]) => {
    t.git.push(args)
    return { stdout: "", stderr: "" }
  },
}))

import { keepMemoryProposal, discardMemoryProposal } from "./actions"
import { listProposals, proposeFactChange } from "./proposals"

beforeAll(() => {
  mkdirSync(path.join(root, "definitions/ontology"), { recursive: true })
  writeFileSync(path.join(root, "definitions/ontology/company.yaml"), "company_summary:\n  domain: old\n")
})
afterAll(() => rmSync(base, { recursive: true, force: true }))

describe("keepMemoryProposal / discardMemoryProposal", () => {
  it("a Keep through the action shows as kept to the next reader (AC10)", async () => {
    const p = await proposeFactChange("acme", { changes: [{ field: "company_summary.domain", value: "new" }], origin: "chat" })
    if (!p.ok) throw new Error(p.message)
    expect(await keepMemoryProposal("acme", p.proposal.id)).toEqual({ ok: true, message: "Saved to your company file." })
    expect((await listProposals("acme"))[0]).toMatchObject({ id: p.proposal.id, status: "kept" })
    expect(t.git.some((a) => a.includes("commit"))).toBe(true)
  })

  it("answers a bad argument with a sentence rather than throwing", async () => {
    expect(await discardMemoryProposal(42 as unknown as string, "x")).toMatchObject({ ok: false })
  })

  it("a throw inside the core becomes { ok: false, message }, never a bare rethrow (AC36)", async () => {
    vi.resetModules()
    vi.doMock("./proposals", () => ({
      keepProposal: async () => {
        throw new Error("EACCES /secret/path")
      },
      discardProposal: async () => {
        throw new Error("boom")
      },
    }))
    const actions = await import("./actions")
    const kept = await actions.keepMemoryProposal("acme", "id")
    expect(kept.ok).toBe(false)
    expect(kept.message).not.toContain("/secret/path")
    expect(await actions.discardMemoryProposal("acme", "id")).toMatchObject({ ok: false })
    vi.doUnmock("./proposals")
  })
})
