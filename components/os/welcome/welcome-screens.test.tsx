import { describe, it, expect, vi } from "vitest"
import React from "react"

const { recheckAiExecutors, recheckConnectStatus, recheckAllConnectionsState } = vi.hoisted(() => ({
  recheckAiExecutors: vi.fn(async () => []),
  recheckConnectStatus: vi.fn(),
  recheckAllConnectionsState: vi.fn(),
}))
vi.mock("@/lib/connect/connect-actions", () => ({ recheckAiExecutors, recheckConnectStatus, recheckAllConnectionsState, getConnectStatus: vi.fn() }))
vi.mock("@/lib/advanced-mode", () => ({ seedSimpleModeForFreshInstall: vi.fn() }))
vi.mock("@/lib/import/actions", () => ({ scanThisMacAction: vi.fn(() => new Promise(() => {})) }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }))

import * as screens from "./welcome-screens"

// One assistant: the first run has no bot to name and no bot template gallery.
describe("welcome screens", () => {
  it("are the agents and company screens only", () => {
    expect(Object.keys(screens).sort()).toEqual(["AgentsScreen", "CompanyScreen"])
  })

  // The full re-check runs the gog Keychain probes (v70); the welcome screen re-checks on every
  // focus, so it must ask about AI agents only. Runs AgentsScreen's own hooks and effects.
  it("re-checks AI agents only, never the full connection status", async () => {
    // Runs the component's hooks without a renderer by swapping React's internal dispatcher
    // (`__CLIENT_INTERNALS…H`). It supports useState, useRef, useCallback, useMemo and useEffect only,
    // and is React's private API: it can break on any React upgrade, so fix it here when it does.
    const internals = (React as unknown as { __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: { H: unknown } })
      .__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE
    const saved = internals.H
    const effects: Array<() => unknown> = []
    internals.H = {
      useState: (v: unknown) => [typeof v === "function" ? (v as () => unknown)() : v, () => {}],
      useRef: (v: unknown) => ({ current: v }),
      useCallback: (fn: unknown) => fn,
      useMemo: (fn: () => unknown) => fn(),
      useEffect: (fn: () => unknown) => void effects.push(fn),
    }
    const listeners = { addEventListener: vi.fn(), removeEventListener: vi.fn(), visibilityState: "visible" }
    vi.stubGlobal("window", listeners)
    vi.stubGlobal("document", listeners)
    try {
      screens.AgentsScreen()
      effects.forEach((fn) => fn())
      await Promise.resolve()
    } finally {
      internals.H = saved
      vi.unstubAllGlobals()
    }
    expect(recheckAiExecutors).toHaveBeenCalledTimes(1)
    expect(recheckConnectStatus).not.toHaveBeenCalled()
    expect(recheckAllConnectionsState).not.toHaveBeenCalled()
  })
})
