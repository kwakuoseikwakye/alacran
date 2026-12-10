import { describe, it, expect, vi } from "vitest"

const permanentRedirect = vi.fn((url: string) => {
  throw new Error(`NEXT_REDIRECT ${url}`)
})
vi.mock("next/navigation", () => ({ permanentRedirect: (url: string) => permanentRedirect(url) }))

import AskRedirect, { dynamic } from "./page"

describe("the old Ask page (AC13)", () => {
  it("redirects to that company's Home, where the chat lives, never to a 404", async () => {
    await expect(AskRedirect({ params: Promise.resolve({ companyId: "acme" }) })).rejects.toThrow("NEXT_REDIRECT /c/acme/chat")
    expect(permanentRedirect).toHaveBeenCalledWith("/c/acme/chat")
    expect(dynamic).toBe("force-dynamic")
  })
})
