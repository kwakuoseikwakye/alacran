import { getEffectiveAgents } from "@/lib/get-effective-agents"

/** Server-readable so the root layout can resolve a redirect during SSR.
 *  Deliberately a cookie and not localStorage: the redirect happens before
 *  any client script runs. */
export const ACTIVE_COMPANY_COOKIE = "alacran-active-company"

/**
 * The cookie is a hint, never a promise. A company folder can be deleted or
 * renamed between two launches, so the id is only honoured when it is still
 * in the list read off disk; otherwise the caller sends the user to the picker.
 */
export function resolveActiveCompany(
  cookieValue: string | undefined,
  knownIds: string[]
): string | null {
  if (!cookieValue) return null
  return knownIds.includes(cookieValue) ? cookieValue : null
}

/**
 * The company Connected tools speaks for (whether the assistant may use each tool):
 * the one you were last in (the cookie the company shell keeps current), else the
 * only company there is. Null when neither answers; the page then says so.
 */
export function resolveToolsCompany<T extends { id: string; kind: string }>(cookieValue: string | undefined, agents: T[]): T | null {
  const companies = agents.filter((a) => a.kind === "command-set")
  const id = resolveActiveCompany(cookieValue, companies.map((a) => a.id))
  return companies.find((a) => a.id === id) ?? (companies.length === 1 ? companies[0] : null)
}

const MACHINE_SCOPED: Record<string, string> = {
  "/connect": "/system/connectors",
  "/integrations": "/system/connectors",
  "/connections": "/system/connectors",
  "/settings": "/system/settings",
}

const COMPANY_SCOPED: Record<string, string> = {
  "/files": "files",
  "/activity": "activity",
  // The Skills page is the list beside the chat now.
  "/skills": "chat?skills=1",
  // Removed in 1.0: land on the assistant's chat; the old Approvals page opens it with the tray.
  "/assistant": "chat",
  "/network": "chat",
  "/doctor": "chat",
  "/roadmap": "chat",
  "/analytics": "chat",
  "/personas": "chat",
  "/social": "chat",
  "/social/beehiiv": "chat",
  "/funnel": "chat",
  "/org": "chat",
  "/tasks": "chat?waiting=1",
  "/brain": "brain",
  "/terminal": "terminal",
}

/**
 * Where a pre-OS-shell URL goes now. Returns null for paths this owns nothing
 * of, so the caller can fall through rather than redirecting everything.
 */
export function legacyRedirect(pathname: string, activeId: string | null): string | null {
  const machine = MACHINE_SCOPED[pathname]
  if (machine) return machine

  const company = COMPANY_SCOPED[pathname]
  if (!company) return null
  return activeId ? `/c/${activeId}/${company}` : "/"
}

export async function getActiveCompanyRoot(companyId: string): Promise<string | null> {
  const agents = await getEffectiveAgents()
  const match = agents.find((a) => a.id === companyId)
  return match ? match.rootPath : null
}
