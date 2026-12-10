import { describe, it, expect, vi, beforeEach } from "vitest"
import React from "react"
globalThis.React = React

vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`)
  },
}))
vi.mock("@/lib/get-effective-agents", () => ({ getEffectiveAgents: vi.fn() }))
vi.mock("@/components/os/welcome/welcome-screens", () => ({ AgentsScreen: () => null, CompanyScreen: () => null }))

import WelcomePage, { dynamic } from "./page"
import { getEffectiveAgents } from "@/lib/get-effective-agents"
import { AgentsScreen, CompanyScreen } from "@/components/os/welcome/welcome-screens"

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

  // One assistant: there is no bot to name, so an old ?step=3 link from a created company goes home.
  it("has no screen 3: ?step=3 goes home", async () => {
    vi.mocked(getEffectiveAgents).mockResolvedValue([{ id: "acme", name: "Acme", rootPath: "/fake/acme", kind: "command-set" }] as never)
    await expect(render({ step: "3", company: "acme" })).rejects.toThrow("redirect:/")
  })

  it("every screen is the full-screen welcome layout (no sidebar)", async () => {
    vi.mocked(getEffectiveAgents).mockResolvedValue([])
    expect((await render({})).props).toMatchObject({ className: expect.stringContaining("welcome-page") })
  })
})
