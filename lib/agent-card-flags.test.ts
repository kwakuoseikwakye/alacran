import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterAll, describe, expect, it } from "vitest"
import { canBackUpAgent, getAgentCardFlags, isRemovableAgent } from "./agent-card-flags"
import type { Agent } from "./adapters/types"

let dir = ""
afterAll(() => rm(dir, { recursive: true, force: true }))

describe("remove and backup rules", () => {
  it("the starter built-in is the only one that can't be removed", () => {
    expect(isRemovableAgent({ id: "ai-company-starter-main" })).toBe(false)
    expect(isRemovableAgent({ id: "acme" })).toBe(true)
  })
  it("only a command-set company can be backed up", () => {
    expect(canBackUpAgent({ kind: "command-set" })).toBe(true)
    for (const kind of ["external", "pipeline", "report-log"] as const) expect(canBackUpAgent({ kind })).toBe(false)
  })
  it("the card's flags come from the same predicates", async () => {
    dir = await mkdtemp(path.join(tmpdir(), "flags-"))
    for (const agent of [
      { id: "side", name: "Side", rootPath: dir, kind: "external" },
      { id: "ai-company-starter-main", name: "Starter", rootPath: dir, kind: "external" },
    ] as Agent[]) {
      const flags = await getAgentCardFlags(agent)
      expect(flags.removable).toBe(isRemovableAgent(agent))
      expect(flags.showBackupButton).toBe(canBackUpAgent(agent))
    }
  })
})
