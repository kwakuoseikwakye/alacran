import { describe, it, expect, vi, beforeEach } from "vitest"
import React from "react"
globalThis.React = React

vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`)
  },
}))
vi.mock("@/lib/get-effective-agents", () => ({ getEffectiveAgents: vi.fn() }))
vi.mock("@/lib/bots/bots", () => ({ listBots: vi.fn() }))
vi.mock("@/components/os/welcome/welcome-screens", () => ({ AgentsScreen: () => null, CompanyScreen: () => null, BotScreen: () => null }))

import WelcomePage, { dynamic } from "./page"
import { getEffectiveAgents } from "@/lib/get-effective-agents"
import { listBots } from "@/lib/bots/bots"
import { AgentsScreen, BotScreen, CompanyScreen } from "@/components/os/welcome/welcome-screens"

const render = (search: Record<string, string>) => WelcomePage({ searchParams: Promise.resolve(search) }) as Promise<React.ReactElement>
const child = (tree: React.ReactElement) => (tree.props as { children: React.ReactElement }).children

beforeEach(() => vi.clearAllMocks())

describe("/welcome", () => {
  it("is force-dynamic", () => expect(dynamic).toBe("force-dynamic"))

  it("a fresh install sees screen 1, then 2", async () => {
    vi.mocked(getEffectiveAgents).mockResolvedValue([])
    expect(child(await render({})).type).toBe(AgentsScreen)
    expect(child(await render({ step: "2" })).type).toBe(CompanyScreen)
  })

  it("an existing user, even one with only a built-in, goes home (Review Focus 3)", async () => {
    vi.mocked(getEffectiveAgents).mockResolvedValue([{ id: "plh-ops", name: "PLH Ops", rootPath: "/fake/plh", kind: "command-set" }] as never)
    await expect(render({})).rejects.toThrow("redirect:/")
    await expect(render({ step: "2" })).rejects.toThrow("redirect:/")
  })

  it("screen 3 names the company's stored Assistant", async () => {
    vi.mocked(getEffectiveAgents).mockResolvedValue([{ id: "acme", name: "Acme", rootPath: "/fake/acme", kind: "command-set" }] as never)
    vi.mocked(listBots).mockResolvedValue([{ slug: "assistant", name: "Ama" }] as never)
    const screen = child(await render({ step: "3", company: "acme" }))
    expect(screen.type).toBe(BotScreen)
    expect(screen.props).toMatchObject({ companyId: "acme", companyName: "Acme", initialName: "Ama" })
    vi.mocked(listBots).mockResolvedValue([])
    expect(child(await render({ step: "3", company: "acme" })).props).toMatchObject({ initialName: "Assistant" })
  })
})
