import { describe, it, expect, vi, beforeEach } from "vitest"

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("notFound")
  },
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`)
  },
}))
vi.mock("@/lib/get-effective-agents", () => ({ getEffectiveAgents: vi.fn(async () => [{ id: "acme", name: "Acme", rootPath: "/fake/acme", kind: "command-set" }]) }))
// The real listBots over a missing folder: no bots/ means the implicit Assistant.
vi.mock("@/lib/bots/bots", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/bots/bots")>()
  return { ...real, listBots: vi.fn((root: string) => real.listBots(root, { readdir: async () => { throw new Error("ENOENT") } })) }
})

import DashboardPage from "./page"
import { listBots, implicitAssistant } from "@/lib/bots/bots"

const open = (companyId = "acme") => DashboardPage({ params: Promise.resolve({ companyId }) })

beforeEach(() => vi.clearAllMocks())

describe("Home (/c/<id>/dashboard) redirects to the company's first bot", () => {
  it("is force-dynamic", async () => {
    expect((await import("./page")).dynamic).toBe("force-dynamic")
  })

  it("a company without a bots/ folder lands on its implicit Assistant", async () => {
    await expect(open()).rejects.toThrow("redirect:/c/acme/bots/assistant")
    expect(listBots).toHaveBeenCalledWith("/fake/acme")
  })

  it("lands on whichever bot comes first", async () => {
    vi.mocked(listBots).mockResolvedValueOnce([{ ...implicitAssistant(), slug: "billing", name: "Billing", implicit: false }])
    await expect(open()).rejects.toThrow("redirect:/c/acme/bots/billing")
  })

  it("an unknown company is not found", async () => {
    await expect(open("ghost")).rejects.toThrow("notFound")
  })
})
