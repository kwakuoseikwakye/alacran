import { COMPANIES_SUBPATH } from "@/lib/branding"
import { DEFAULT_COMPANY_STARTER_PACK_ID } from "@/lib/company-starter-packs"

/** The first run's three screens before the chat (Ruling 7). The step lives in the URL. */
export type WelcomeStep = 1 | 2 | 3

type AgentLike = { id: string; name: string; kind: string }

export type WelcomeRoute<A extends AgentLike = AgentLike> = { redirect: string } | { step: 1 | 2 } | { step: 3; company: A }

/**
 * Where `/` sends a fresh install: `/welcome` only when the app knows no
 * company at all (built-ins count), so an existing user is never re-onboarded.
 */
export function firstRunRedirect(agents: readonly unknown[]): string | null {
  return agents.length === 0 ? "/welcome" : null
}

/**
 * Validates `?step=` and `?company=`. Screens 1 and 2 exist only while there
 * are no companies; once one exists the only screen left is 3, and only for a
 * registered company the app created or adopted (never an external folder).
 * Anything else goes home.
 */
export function resolveWelcome<A extends AgentLike>(
  params: { step?: string | string[]; company?: string | string[] },
  agents: readonly A[]
): WelcomeRoute<A> {
  const step = typeof params.step === "string" ? params.step : undefined
  const companyId = typeof params.company === "string" ? params.company : undefined
  if (agents.length > 0) {
    const company = step === "3" ? agents.find((a) => a.id === companyId && a.kind === "command-set") : undefined
    return company ? { step: 3, company } : { redirect: "/" }
  }
  return { step: step === "2" ? 2 : 1 }
}

export const WELCOME_CHIPS = ["Solo / freelance", "Shop", "Agency", "Software", "Other"] as const
export type WelcomeChip = (typeof WELCOME_CHIPS)[number]

/** Software gets the engineering pack; everything else (or nothing picked) the default. */
export function packForChip(chip: WelcomeChip | null): string {
  return chip === "Software" ? "software-engineering" : DEFAULT_COMPANY_STARTER_PACK_ID
}

/** Turns a company name into a directory-safe leaf, e.g. "Second Co!" -> "second-co". */
export function slugifyCompanyName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
}

/**
 * `<home>/.alacran/companies/<slug>`, the same place "Add a company" suggests.
 * A name with no Latin letters or digits ("ガラス工房") still gets a folder:
 * `company-<short random>`. The display name stays exactly as typed.
 */
export function companyRootFor(homeDir: string, name: string, random: () => string = () => crypto.randomUUID().slice(0, 8)): string {
  const slug = slugifyCompanyName(name) || `company-${random()}`
  return `${homeDir}/${COMPANIES_SUBPATH.join("/")}/${slug}`
}

export const NAME_TAKEN_TEXT = "There's already a company with that name on this computer. Try a different name."
export const NAME_MISSING_TEXT = "Type a name for your company."
export const CREATE_FAILED_TEXT = "Alacrán couldn't create a folder for this company. Try a different name."

type CreateFn = (
  name: string,
  rootPath: string,
  packId: string
) => Promise<{ ok: true; company: { id: string } } | { ok: false; message: string }>

/**
 * Screen 2's button. Every failure comes back as one of two plain sentences and
 * never carries a path: the underlying messages name folders ("Invalid company
 * path: cannot target system directory '/…'") that mean nothing to this person.
 */
export async function createWelcomeCompany(
  input: { name: string; chip: WelcomeChip | null; homeDir: string },
  create: CreateFn,
  random?: () => string
): Promise<{ ok: true; companyId: string } | { ok: false; message: string }> {
  const name = input.name.trim()
  if (!name) return { ok: false, message: NAME_MISSING_TEXT }
  try {
    const result = await create(name, companyRootFor(input.homeDir, name, random), packForChip(input.chip))
    if (result.ok) return { ok: true, companyId: result.company.id }
    return { ok: false, message: result.message === "This path already exists" ? NAME_TAKEN_TEXT : CREATE_FAILED_TEXT }
  } catch {
    return { ok: false, message: CREATE_FAILED_TEXT }
  }
}

type StartDeps = {
  updateBot: (companyId: string, slug: string, input: { name: string }) => Promise<{ ok: boolean; message?: string }>
  dismissFirstRunGuide: (companyId: string) => Promise<{ ok: boolean }>
}

/**
 * Screen 3's button: rename the company's first bot only if the name changed
 * (`keepName` skips it, the way out after a rename fails), retire the old
 * first-run hero for this company, then hand back where the chat opens.
 */
export async function startChatting(
  input: { companyId: string; botSlug: string; initialName: string; name: string; keepName?: boolean },
  deps: StartDeps
): Promise<{ ok: true; href: string } | { ok: false; message: string }> {
  const name = input.keepName ? input.initialName : input.name.trim()
  if (!name) return { ok: false, message: "Give your bot a name." }
  try {
    if (name !== input.initialName) {
      const renamed = await deps.updateBot(input.companyId, input.botSlug, { name })
      if (!renamed.ok) return { ok: false, message: renamed.message ?? "Couldn't save that name. Try again." }
    }
  } catch {
    return { ok: false, message: "Couldn't save that name. Try again." }
  }
  // Best effort: if this fails the old guide shows once, which is only a nudge.
  await deps.dismissFirstRunGuide(input.companyId).catch(() => null)
  return { ok: true, href: `/c/${encodeURIComponent(input.companyId)}/bots/${encodeURIComponent(input.botSlug)}/new` }
}

/** Runs `fn` once per ref: the guard against Strict Mode's double-invoked effects. */
export function once(ref: { current: boolean }, fn: () => void): void {
  if (ref.current) return
  ref.current = true
  fn()
}

/** Ruling 8: the first bot's empty chat opens with this, while the company file says nothing yet. */
export function openingLineFor(input: {
  isFirstBot: boolean
  commandSet: boolean
  empty: boolean
  profileAnswered: boolean
  /** The old first-run hero is on screen (an existing, never-dismissed company): it asks the same thing. */
  heroShowing: boolean
  companyName: string
}): string | undefined {
  if (!input.isFirstBot || !input.commandSet || !input.empty || input.profileAnswered || input.heroShowing) return undefined
  return `Hi! I don't know anything about ${input.companyName} yet. What do you sell, and who to?`
}

const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`

/** "34 skills from Claude Code · 2 tools from Claude Desktop". Sources with nothing are omitted, never shown as zero. */
export function sourcesLine(sources: readonly { label: string; skills: number; tools: number }[]): string {
  return sources
    .filter((s) => s.skills > 0 || s.tools > 0)
    .map((s) => {
      const parts = [s.skills > 0 ? count(s.skills, "skill") : null, s.tools > 0 ? count(s.tools, "tool") : null].filter(Boolean)
      return `${parts.join(" and ")} from ${s.label}`
    })
    .join(" · ")
}
