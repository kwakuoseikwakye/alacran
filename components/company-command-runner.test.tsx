import { describe, it, expect, vi } from "vitest"
import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { getCompanyCommand } from "@/lib/company-commands/registry"
globalThis.React = React

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }))
// Hidden on the server until the browser says Advanced is on; shown here so its words can be read.
vi.mock("@/components/advanced-only", () => ({ AdvancedOnly: ({ children }: { children: React.ReactNode }) => children }))

const { CompanyCommandRunner } = await import("./company-command-runner")
const html = (id: string) => renderToStaticMarkup(<CompanyCommandRunner command={getCompanyCommand(id)!} agentId="acme" />)

describe("what the daily-run panel promises about saving", () => {
  it.each(["refresh", "digest", "orientation", "sync-funnel"])("%s waits at every level, so it says nothing is committed without approval", (id) => {
    expect(html(id)).toContain("nothing is committed without you approving it")
  })

  it.each(["handoff", "sync-social"])("%s saves itself at Auto and Full access, so it says so", (id) => {
    expect(html(id)).not.toContain("nothing is committed without you approving it")
    expect(html(id)).toContain("At Full access or Auto a clean result saves itself")
  })
})
