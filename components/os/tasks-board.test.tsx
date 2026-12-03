import { describe, it, expect, vi, beforeEach } from "vitest"
import React from "react"
globalThis.React = React

import { TasksBoard } from "./tasks-board"
import * as CompanyCommandResult from "@/lib/company-commands/company-command-result"

vi.mock("next/link", () => ({ default: "a" }))

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    refresh: vi.fn(),
  }),
}))

vi.mock("@/lib/company-commands/batch-approve", () => ({
  batchCommitSafeReviews: vi.fn(),
}))

vi.mock("@/lib/company-commands/company-command-result", () => ({
  getCompanyCommandResult: vi.fn(),
}))

vi.mock("@/lib/company-commands/commit-company-command-result", () => ({
  commitCompanyCommandResult: vi.fn(),
}))

vi.mock("@/lib/company-commands/discard-company-command-result", () => ({
  discardCompanyCommandResult: vi.fn(),
}))

type ReactWithInternals = typeof React & {
  __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?: {
    H?: Record<string, unknown>
  }
}

describe("TasksBoard", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    const reactAny = React as ReactWithInternals
    if (reactAny.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE) {
      reactAny.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE.H = {
        useCallback: (cb: unknown) => cb,
        useTransition: () => [false, (cb: () => void) => cb()],
        useState: (initial: unknown) => [
          typeof initial === "function" ? (initial as () => unknown)() : initial,
          () => {},
        ],
        useEffect: (cb: () => void | (() => void)) => {
          cb()
        },
      }
    }
  })

  // The tray hides when nothing waits, so the board's empty branch says nothing (AC16).
  it("renders nothing when no reviews are waiting", () => {
    expect(TasksBoard({ reviews: [] })).toBeNull()
  })

  it("renders pending review cards and summary banner when reviews exist", () => {
    vi.mocked(CompanyCommandResult.getCompanyCommandResult).mockResolvedValueOnce({
      changed: true,
      outputPath: "notes/company/sessions/2026-09-19.md",
      oldText: "",
      newText: "# Notes\nContent",
      extraFiles: [],
      strays: null,
    })

    const el = TasksBoard({
      reviews: [{ agentId: "test-co", commandId: "session-note" }],
    })
    expect(el).not.toBeNull()
    const str = JSON.stringify(el)
    expect(str).toContain("pending review")
    expect(str).toContain("session-note")
  })

  it("has no fake Waiting/History tabs", () => {
    const str = JSON.stringify(TasksBoard({ reviews: [{ agentId: "test-co", commandId: "digest" }] }))
    expect(str).not.toContain("History")
    expect(str).not.toContain("native-approvals-tabs")
  })
})
