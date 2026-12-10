import { beforeEach, describe, expect, it, vi } from "vitest"

const getCompanyRemoteImpl = vi.fn()
vi.mock("./backup-company-impl", () => ({ getCompanyRemoteImpl, backupCompanyImpl: vi.fn() }))
vi.mock("./restore-company-impl", () => ({ restoreCompanyImpl: vi.fn() }))

const { getBackupStates } = await import("./github-actions")

beforeEach(() => getCompanyRemoteImpl.mockReset())

describe("getBackupStates", () => {
  it.each([undefined, null, "acme", [1], ["x".repeat(201)]])("refuses %# without running git", async (input) => {
    await expect(getBackupStates(input as string[])).resolves.toEqual({ ok: false, message: expect.any(String) })
    expect(getCompanyRemoteImpl).not.toHaveBeenCalled()
  })

  it("checks one company at a time and reports each", async () => {
    let running = 0
    let peak = 0
    getCompanyRemoteImpl.mockImplementation(async (id: string) => {
      peak = Math.max(peak, ++running)
      await Promise.resolve()
      running--
      if (id === "b") throw new Error("boom")
      return id === "a" ? { ok: true, remoteUrl: "https://github.com/me/a.git" } : { ok: true, remoteUrl: null }
    })
    await expect(getBackupStates(["a", "b", "c", "a"])).resolves.toEqual({
      ok: true,
      states: { a: "https://github.com/me/a.git", b: false, c: null },
    })
    expect(peak).toBe(1)
    expect(getCompanyRemoteImpl).toHaveBeenCalledTimes(3)
  })

  it("caps how many it checks", async () => {
    getCompanyRemoteImpl.mockResolvedValue({ ok: true, remoteUrl: null })
    const ids = Array.from({ length: 80 }, (_, i) => `c${i}`)
    const res = await getBackupStates(ids)
    expect(getCompanyRemoteImpl).toHaveBeenCalledTimes(50)
    expect(res.ok && Object.keys(res.states)).toHaveLength(50)
  })
})
