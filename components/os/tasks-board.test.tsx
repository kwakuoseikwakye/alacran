import { describe, it, expect, vi, beforeEach } from "vitest"
import React from "react"
globalThis.React = React

import { readFileSync } from "node:fs"
import path from "node:path"
import { namesStrays, TasksBoard } from "./tasks-board"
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

  // Owner, 2026-12-12: at Auto a review waits only when the sweep refused it, and the tray says why (AC10).
  it("a review the Auto sweep refused says it waited, and why", () => {
    vi.mocked(CompanyCommandResult.getCompanyCommandResult).mockResolvedValue({ changed: true, outputPath: "notes/company/messages/m.md", oldText: "", newText: "x", extraFiles: [], strays: [] })
    const why = "This job reads text written by people outside this company, so its result always waits for you to read it."
    const el = TasksBoard({ reviews: [{ agentId: "test-co", commandId: "check-messages", waiting: why }] })
    expect(JSON.stringify(el)).toContain("Waited for you")
    const find = (node: unknown): React.ReactElement | null => {
      if (!node || typeof node !== "object") return null
      if (Array.isArray(node)) return node.map(find).find(Boolean) ?? null
      const n = node as React.ReactElement<{ children?: unknown; review?: unknown }>
      if (n.props?.review && typeof n.type === "function") return n
      return find(n.props?.children)
    }
    // The card's own hooks, on top of the board's mocked ones (useRef, useMemo).
    const H = (React as ReactWithInternals).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?.H
    if (H) Object.assign(H, { useRef: (v: unknown) => ({ current: v }), useMemo: (f: () => unknown) => f(), useContext: () => undefined })
    const card = find(el)!
    const rendered = JSON.stringify((card.type as (p: unknown) => unknown)(card.props))
    expect(rendered).toContain(why)
    expect(rendered).toContain("Waited for you")
    const plain = find(TasksBoard({ reviews: [{ agentId: "test-co", commandId: "digest" }] }))!
    expect(JSON.stringify((plain.type as (p: unknown) => unknown)(plain.props))).toContain("Ready for your decision")
  })

  // Design r0: a reason that already names the files outside the folder doesn't get the same callout a second time.
  it("knows which waiting reasons already name the stray files", () => {
    expect(namesStrays("This run also changed 2 file(s) outside its own folder: a.md, b.md")).toBe(true)
    expect(namesStrays("Couldn't verify what else this run touched.")).toBe(true)
    expect(namesStrays("This job reads text written by people outside this company, so its result always waits for you to read it.")).toBe(false)
    expect(namesStrays(undefined)).toBe(false)
  })

  // Design r0: at 390px the card's action buttons wrap instead of pushing the tray sideways.
  it("the card's action row wraps", () => {
    const src = readFileSync(path.join(__dirname, "tasks-board.tsx"), "utf-8")
    expect(src).toContain('<div className="flex flex-wrap gap-2 pt-1">')
    expect(src).not.toContain('<div className="flex gap-2 pt-1">')
  })
})
