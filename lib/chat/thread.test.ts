import { describe, it, expect } from "vitest"
import {
  chatStarters,
  buildThread,
  CARD_BREAK,
  cardsOf,
  splitLive,
  withBreaks,
  chatReducer,
  chatTips,
  chipLabel,
  describeTransportFailure,
  draftKey,
  isChatTurn,
  failureActions,
  initialChatState,
  mergeServerTurns,
  parseSseFrames,
  type AssistantTurn,
  type ChatTurn,
  type LiveAnswer,
  type UserTurn,
} from "./thread"
import { LEVEL_LABEL } from "@/lib/chat-engine/types"

const user = (id: string, at: string, text = id): UserTurn => ({ v: 1, id, role: "user", text, at })
const answer = (id: string, replyTo: string, at: string, status: AssistantTurn["status"] = "finished"): AssistantTurn => ({
  v: 1, id, role: "assistant", replyTo, status, text: `re ${replyTo}`, sources: [], cards: [], executorId: "claude-code", at,
})

describe("buildThread (AC15)", () => {
  it("pairs each message with its latest answer and marks one with no answer as interrupted", () => {
    const turns: ChatTurn[] = [
      user("u1", "2026-11-05T10:00:00Z"),
      answer("a1", "u1", "2026-11-05T10:00:05Z", "failed"),
      answer("a1b", "u1", "2026-11-05T10:01:00Z"),
      user("u2", "2026-11-05T10:02:00Z"),
    ]
    const thread = buildThread(turns)
    expect(thread.map((e) => [e.user.id, e.answer?.id ?? null, e.interrupted])).toEqual([
      ["u1", "a1b", false],
      ["u2", null, true],
    ])
    expect(failureActions({ kind: "stopped" })).toEqual(["try-again"])
  })

  it("is not interrupted while that very message is still being answered", () => {
    expect(buildThread([user("u1", "2026-11-05T10:00:00Z")], "u1")[0].interrupted).toBe(false)
  })
})

describe("failureActions (AC32)", () => {
  it("gives each failure its fixing button", () => {
    expect(failureActions({ kind: "out-of-usage", resetAt: "2026-11-05T15:00:00Z" })).toEqual(["send-later", "switch-ai"])
    expect(failureActions({ kind: "out-of-usage" })).toEqual(["try-again", "switch-ai"])
    expect(failureActions({ kind: "signed-out" })).toEqual(["sign-in"])
    expect(failureActions({ kind: "not-installed" })).toEqual(["install"])
    expect(failureActions({ kind: "timed-out" })).toEqual(["try-again"])
    expect(failureActions({ kind: "unsupported" })).toEqual(["switch-ai", "try-again"])
    expect(failureActions({ kind: "other" })).toEqual(["try-again", "details"])
  })
})

describe("describeTransportFailure (AC33)", () => {
  it("keeps codes, fetch errors and stack text out of the sentence and in the detail", () => {
    const cases = [
      describeTransportFailure({ error: new TypeError("Failed to fetch") }),
      describeTransportFailure({ status: 403 }),
      describeTransportFailure({ status: 500 }),
      describeTransportFailure({ dropped: true }),
    ]
    for (const f of cases) {
      expect(f.message).not.toMatch(/\b\d{3}\b|fetch|at \w+ \(|HTTP/i)
      expect(f.message).toContain("Your message is still here.")
    }
    expect(cases[0].detail).toBe("Failed to fetch")
    expect(cases[1].detail).toBe("HTTP 403")
  })
})

describe("draftKey (AC17)", () => {
  it("is per chat: company and chat each tell drafts apart", () => {
    const ref = { companyId: "acme", chatId: "11111111-2222-4333-8444-555555555555" }
    const keys = [ref, { ...ref, companyId: "other" }, { ...ref, chatId: "new" }].map(draftKey)
    expect(new Set(keys).size).toBe(3)
  })
  // A draft typed before there was one assistant keeps its key.
  it("keeps the literal assistant segment, so old drafts survive", () => {
    expect(draftKey({ companyId: "acme", chatId: "new" })).toBe("alacran.chat.draft.acme.assistant.new")
  })
})

describe("mergeServerTurns and chatReducer (AC18)", () => {
  const base = [user("u1", "2026-11-05T10:00:00Z")]

  it("adds turns the server has that the page doesn't, in time order, without duplicates", () => {
    const merged = mergeServerTurns(base, [user("u0", "2026-11-05T09:00:00Z"), ...base, answer("a1", "u1", "2026-11-05T10:00:05Z")], false)
    expect(merged.map((t) => t.id)).toEqual(["u0", "u1", "a1"])
  })

  it("a refresh mid-answer leaves the streaming text and the turns exactly as they were", () => {
    let state = initialChatState(base)
    state = chatReducer(state, { type: "send", turn: user("u2", "2026-11-05T10:05:00Z") })
    state = chatReducer(state, { type: "text", text: "Half an ans" })
    const before = state
    state = chatReducer(state, { type: "server", turns: [...base, answer("late", "u1", "2026-11-05T10:06:00Z")] })
    expect(state).toBe(before)
    expect(mergeServerTurns(base, [answer("x", "u1", "2026-11-05T10:00:05Z")], true)).toBe(base)
    state = chatReducer(state, { type: "end", answer: answer("a2", "u2", "2026-11-05T10:05:10Z") })
    expect(state.live).toBeNull()
    expect(state.liveAnswers).toEqual(["a2"])
  })

  it("Show earlier messages works while an answer is written: what came before the first message goes in, nothing else", () => {
    let state = chatReducer(initialChatState(base), { type: "send", turn: user("u2", "2026-11-05T10:05:00Z") })
    const live = state.live
    state = chatReducer(state, { type: "server", turns: [user("u0", "2026-11-05T09:00:00Z"), ...base, answer("late", "u2", "2026-11-05T10:06:00Z")] })
    expect(state.turns.map((t) => t.id)).toEqual(["u0", "u1", "u2"])
    expect(state.live).toBe(live)
  })

  it("a refusal before saving takes the message back out; a dropped stream keeps it with a failure", () => {
    let state = chatReducer(initialChatState([]), { type: "send", turn: user("u1", "2026-11-05T10:00:00Z") })
    expect(chatReducer(state, { type: "refused", turnId: "u1", unsaved: true }).turns).toEqual([])
    state = chatReducer(state, { type: "dropped", turnId: "u1", failure: describeTransportFailure({ dropped: true }) })
    expect(state.turns).toHaveLength(1)
    expect(state.dropped.u1.kind).toBe("other")
    expect(chatReducer(state, { type: "retry", turnId: "u1" }).dropped.u1).toBeUndefined()
  })
})

describe("parseSseFrames", () => {
  it("returns complete frames and keeps the partial rest", () => {
    const { events, rest } = parseSseFrames(`data: {"type":"start"}\n\ndata: not json\n\ndata: {"type":"te`)
    expect(events).toEqual([{ type: "start" }])
    expect(rest).toBe(`data: {"type":"te`)
  })
})

describe("chatTips (AC26)", () => {
  const now = new Date("2026-11-05T12:00:00Z")
  const unfilled = { facts: [{ field: "company_summary.name", label: "Business name", value: "Acme" }, { field: "company_summary.domain", label: "", value: "<<TODO>>" }], files: [] }

  it("a missing or unfilled company file gets a tip to start describing the business", () => {
    expect(chatTips({ facts: [], files: [] }, { canSave: true, now })[0]).toBe("Help me describe my business")
    expect(chatTips(unfilled, { canSave: true, now })[0]).toBe("Help me describe my business")
  })

  it("a company with facts and recent notes gets the knowing and the weekly tips", () => {
    const memory = {
      facts: [{ field: "company_summary.domain", label: "", value: "We bake" }],
      files: [{ path: "notes/company/sessions/2026-11-03-call.md", kind: "note" as const, date: "2026-11-03" }],
    }
    expect(chatTips(memory, { canSave: true, now })).toEqual(["What do you know about us?", "Tell me something new about your business", "Summarize my week"])
    expect(chatTips({ ...memory, files: [] }, { canSave: false, now })).toEqual(["What do you know about us?"])
  })
})

describe("chipLabel (AC25)", () => {
  it("names a dated file the way people say dates, without Intl", () => {
    const now = new Date("2026-11-05T12:00:00Z")
    expect(chipLabel({ path: "docs/decisions/2026-10-12-pricing.md", name: "Pricing decision", date: "2026-10-12" }, now)).toBe("Pricing decision · 12 Oct")
    expect(chipLabel({ path: "x", name: "Old note", date: "2025-03-01" }, now)).toBe("Old note · 1 Mar 2025")
    expect(chipLabel({ path: "x", name: "Undated" }, now)).toBe("Undated")
  })
})

describe("isChatTurn: the routine tag (F4 fix 2)", () => {
  const base = { v: 1, id: "u", role: "user", text: "hi", at: "2026-11-09T07:00:00Z" }
  it("keeps a well-formed tag", () => {
    const t = { ...base, routine: { id: "morning", name: "Morning" } }
    expect(isChatTurn(t)).toBe(true)
    expect(t.routine).toEqual({ id: "morning", name: "Morning" })
  })
  it.each([[true], ["morning"], [null], [{ id: "m" }], [{ id: 1, name: "M" }], [{ name: "M" }]])("drops a malformed tag %j but keeps the message", (routine) => {
    const t: Record<string, unknown> = { ...base, routine }
    expect(isChatTurn(t)).toBe(true)
    expect(t).not.toHaveProperty("routine")
  })
})

describe("isChatTurn: the team tag", () => {
  const base = { v: 1, id: "u", role: "user", text: "hi", at: "2026-11-09T07:00:00Z" }
  it("keeps a run id", () => {
    const t = { ...base, team: "11111111-1111-4111-8111-111111111111" }
    expect(isChatTurn(t)).toBe(true)
    expect(t.team).toBe("11111111-1111-4111-8111-111111111111")
  })
  it.each([[true], ["../x"], [null], [{}]])("drops a malformed tag %j but keeps the message", (team) => {
    const t: Record<string, unknown> = { ...base, team }
    expect(isChatTurn(t)).toBe(true)
    expect(t).not.toHaveProperty("team")
  })
})

// AC15: an empty chat's suggestions come only from data the page has, at most three.
describe("chatStarters", () => {
  it("puts the waiting question first when something waits, and keeps three", () => {
    expect(chatStarters(2, ["a", "b", "c"])).toEqual(["What's waiting for my OK?", "a", "b"])
  })
  it("is the tips alone when nothing waits", () => {
    expect(chatStarters(0, ["a"])).toEqual(["a"])
  })
  it("is nothing when there is nothing real to suggest", () => {
    expect(chatStarters(0, [])).toEqual([])
  })
})

// AC27: the one request the app knows is kept; anything else is dropped, never acted on.
describe("isChatTurn: the skill request", () => {
  const base = { v: 1, id: "u", role: "user", text: "Make a skill from this chat.", at: "2026-12-03T07:00:00Z" }
  it("keeps request: skill and drops any other", () => {
    const kept: Record<string, unknown> = { ...base, request: "skill" }
    expect(isChatTurn(kept)).toBe(true)
    expect(kept.request).toBe("skill")
    for (const request of ["x", 1, null, { skill: true }]) {
      const t: Record<string, unknown> = { ...base, request }
      expect(isChatTurn(t)).toBe(true)
      expect(t).not.toHaveProperty("request")
    }
  })
})

describe("chat engine fields (Task 1)", () => {
  it("isChatTurn accepts a pre-engine assistant turn unchanged", () => {
    const old = answer("a1", "u1", "2026-11-05T10:00:05Z")
    const copy = JSON.parse(JSON.stringify(old))
    expect(isChatTurn(copy)).toBe(true)
    expect(copy).toEqual(old)
  })

  it("isChatTurn accepts an engine turn", () => {
    const turn: AssistantTurn = {
      ...answer("a2", "u1", "2026-11-05T10:00:05Z"),
      steps: [{ id: "s1", kind: "edit", title: "Edited notes/plan.md", status: "done", startedAt: "2026-11-05T10:00:01Z" }],
      model: "opus",
      level: "ask",
      cards: [
        { kind: "permission", requestId: "r1", stepId: "s1", verb: "run", target: "git status", outcome: "denied" },
        { kind: "gate", id: "g1", row: "publication", title: "Email to Ama", draft: "Hi Ama", next: "Save it", outcome: "pending" },
      ],
    }
    expect(isChatTurn(JSON.parse(JSON.stringify(turn)))).toBe(true)
  })

  it("drops steps that aren't a list, never throws on them", () => {
    const turn = { ...answer("a3", "u1", "2026-11-05T10:00:05Z"), steps: "nope" } as unknown as AssistantTurn
    expect(isChatTurn(turn)).toBe(true)
    expect(turn.steps).toBeUndefined()
  })

  it("LEVEL_LABEL names every level", () => {
    expect(Object.keys(LEVEL_LABEL)).toEqual(["ask", "auto-edits", "approve-for-me", "full-access"])
    expect(LEVEL_LABEL).toEqual({ ask: "Ask", "auto-edits": "Auto", "approve-for-me": "Approve for me", "full-access": "Full access" })
  })
})

describe("saved card breaks", () => {
  const B = "\uE000"
  it("cardsOf with no breaks is one card", () => {
    expect(cardsOf({ text: "hello" })).toEqual(["hello"])
  })
  it("cardsOf splits at offsets and trims each card", () => {
    expect(cardsOf({ text: "a\n\nb", breaks: [3] })).toEqual(["a", "b"])
  })
  it("withBreaks turns sentinels into offsets", () => {
    const r = withBreaks(`a${B}b${B}c`, 100)
    expect(r).toEqual({ text: "a\n\nb\n\nc", breaks: [3, 6] })
    expect(cardsOf(r)).toEqual(["a", "b", "c"])
  })
  it("breaks past the saved text are dropped", () => {
    expect(withBreaks(`aaaa${B}bbbb`, 5).breaks).toEqual([])
  })
  it("a sentinel at the start, end, or doubled makes no empty card", () => {
    for (const t of [`${B}a${B}b`, `a${B}b${B}`, `a${B}${B}b`]) {
      const r = withBreaks(t, 100)
      expect(cardsOf(r)).toEqual(["a", "b"].slice(0, cardsOf(r).length))
      expect(cardsOf(r).every((c) => c.length > 0)).toBe(true)
    }
    expect(withBreaks(`a${B}${B}b`, 100)).toEqual({ text: "a\n\nb", breaks: [3] })
  })
  it("splitLive splits on the sentinel and drops empty parts", () => {
    expect(splitLive(`a${B}${B} ${B}b`)).toEqual(["a", "b"])
    expect(CARD_BREAK).toBe(B)
  })
  it("isChatTurn drops breaks that are not ascending positive integers", () => {
    const t = (breaks: unknown) => ({ ...answer("a", "u", "t"), text: "abcdef", breaks }) as unknown
    const good = t([2, 4]) as AssistantTurn
    expect(isChatTurn(good) && good.breaks).toEqual([2, 4])
    for (const bad of [[4, 2], [0], [1.5], [2, 2], ["a"], "x"]) {
      const o = t(bad) as AssistantTurn
      expect(isChatTurn(o)).toBe(true)
      expect(o.breaks).toBeUndefined()
    }
  })
})

describe("live activity", () => {
  it("a page-started live answer begins as thinking with startedAt set", () => {
    const user = { v: 1, id: "u1", role: "user", text: "hi", at: "t" } as unknown as UserTurn
    const s = chatReducer(initialChatState([]), { type: "send", turn: user })
    expect(s.live?.activity).toBe("thinking")
    expect(Number.isNaN(Date.parse(s.live!.startedAt))).toBe(false)
  })

  it("activity updates the live answer", () => {
    const user = { v: 1, id: "u1", role: "user", text: "hi", at: "t" } as unknown as UserTurn
    let s = chatReducer(initialChatState([]), { type: "send", turn: user })
    s = chatReducer(s, { type: "activity", activity: "writing" })
    expect(s.live?.activity).toBe("writing")
    expect(chatReducer(initialChatState([]), { type: "activity", activity: "writing" }).live).toBeNull()
  })

  it("an older snapshot without activity does not crash", () => {
    const old = { turnId: "u1", text: "", steps: [], cards: [], agentId: "", model: "" } as unknown as LiveAnswer
    const s = chatReducer(initialChatState([]), { type: "snapshot", live: old })
    expect(s.live?.activity).toBe("thinking")
    expect(typeof s.live?.startedAt).toBe("string")
  })
})
