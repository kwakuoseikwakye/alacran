/**
 * The team runs this process is running, shared by the runner and the chat so neither imports the other. What only
 * lives while the app does — whether the loop is running, which hidden chat is answering — sits here, on globalThis.
 */
export type Controller = { companyId: string; /** The chat the person started the team in. */ chatId?: string; running: boolean; stopRequested: boolean; owesFinish: boolean; activeChatId?: string }
type Registry = { controllers: Map<string, Controller>; chains: Map<string, Promise<unknown>>; pending: Set<Promise<unknown>> }
const KEY = Symbol.for("alacran.teamRuns")
export const teamRegistry = (): Registry =>
  ((globalThis as Record<symbol, unknown>)[KEY] ??= { controllers: new Map(), chains: new Map(), pending: new Set() }) as Registry

/** The chat's refusal while a team holds the company: its writes would become the run's. */
export const TEAM_WORKING = "The team is working in this company. Wait for it, or press Stop on its card."

/** A run in this company has a live controller: from the plan until it finishes (the company lock is held throughout). */
export const teamWorkingIn = (companyId: string): boolean => [...teamRegistry().controllers.values()].some((c) => c.companyId === companyId)

/** Test seam: a live team run in `companyId`; returns its removal. */
export function _registerTeamForTests(companyId: string): () => void {
  const id = `test-${Math.random()}`
  teamRegistry().controllers.set(id, { companyId, running: true, stopRequested: false, owesFinish: false })
  return () => void teamRegistry().controllers.delete(id)
}
