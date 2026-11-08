import { describe, expect, it } from "vitest"
import { gatherSingleCompanyContext } from "./ask-company-impl"

describe("gatherSingleCompanyContext", () => {
  it("gathers company summary, handoff, recent session, and decisions when files exist", async () => {
    const files: Record<string, string> = {
      "/fake/docs/company-summary.md": "# Acme\nAcme widgets",
      "/fake/HANDOFF.md": "# Handoff\nFinished feature X",
      "/fake/notes/company/sessions/2026-09-01-session.md": "# Session\nDid A and B",
      "/fake/docs/decisions/2026-09-01-auth.md": "# Decision\nUse JWT",
    }
    const mockReadFile = async (p: string) => {
      if (files[p]) return files[p]
      throw new Error(`ENOENT: ${p}`)
    }
    const mockReadDir = async (dir: string) => {
      if (dir === "/fake/notes/company/sessions") return ["2026-09-01-session.md"]
      if (dir === "/fake/docs/decisions") return ["2026-09-01-auth.md"]
      return []
    }

    const context = await gatherSingleCompanyContext("/fake", mockReadFile, mockReadDir)
    expect(context).toContain("## docs/company-summary.md\n# Acme\nAcme widgets")
    expect(context).toContain("## HANDOFF.md (latest entry)\n# Handoff\nFinished feature X")
    expect(context).toContain("## notes/company/sessions/2026-09-01-session.md\n# Session\nDid A and B")
    expect(context).toContain("## docs/decisions/2026-09-01-auth.md\n# Decision\nUse JWT")
  })

  it("gathers live operational records, retros, and metrics when available", async () => {
    const transactionsYaml = `records:
  - id: tx-1
    type: income
    amount: 50000
  - id: tx-2
    type: expense
    amount: 12000`

    const leadsYaml = `records:
  - id: lead-1
    stage: qualified
    value: 80000`

    const retroMd = `# Retro: Q3 Review\nShipped all milestones on time.`

    const files: Record<string, string> = {
      "/fake/records/finances/transactions.yaml": transactionsYaml,
      "/fake/records/funnel/leads.yaml": leadsYaml,
      "/fake/docs/retros/2026-09-01-q3.md": retroMd,
    }
    const mockReadFile = async (p: string) => {
      if (files[p]) return files[p]
      throw new Error(`ENOENT: ${p}`)
    }
    const mockReadDir = async (dir: string) => {
      if (dir === "/fake/records") return ["finances", "funnel"]
      if (dir === "/fake/docs/retros") return ["2026-09-01-q3.md"]
      return []
    }

    const context = await gatherSingleCompanyContext("/fake", mockReadFile, mockReadDir)
    expect(context).toContain("## docs/retros/2026-09-01-q3.md")
    expect(context).toContain("Shipped all milestones on time.")
    expect(context).toContain("## Live Operational Records & Metrics")
    expect(context).toContain("Ledger Balance: $38,000")
    expect(context).toContain("Pipeline: $80,000 across 1 active deal(s)")
    expect(context).toContain("Departments: Finances, Funnel")
  })

  it("names the current name and real folder of a defined department, and leaves a folder without a definition as its title", async () => {
    const files: Record<string, string> = {
      "/fake/definitions/departments.yaml": `departments:\n  - slug: sales-ops\n    name: Revenue Team\n    purpose: Deals.\n    color: "#0369a1"\n`,
    }
    const mockReadFile = async (p: string) => {
      if (files[p]) return files[p]
      throw new Error(`ENOENT: ${p}`)
    }
    const mockReadDir = async (dir: string) => (dir === "/fake/records" ? ["sales-ops", "finances"] : [])

    const context = await gatherSingleCompanyContext("/fake", mockReadFile, mockReadDir)
    expect(context).toContain("Departments: Revenue Team (folder: sales-ops), Finances")
  })

  it("gracefully returns empty string if no files exist", async () => {
    const mockReadFile = async () => {
      throw new Error("ENOENT")
    }
    const mockReadDir = async () => []

    const context = await gatherSingleCompanyContext("/nonexistent", mockReadFile, mockReadDir)
    expect(context).toBe("")
  })
})
