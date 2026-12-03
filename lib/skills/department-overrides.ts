import { DEPARTMENT_ORDER } from "../company-starter-packs"

/**
 * Which department a user has filed a skill or command under, overriding the
 * one derived from the pack that ships it (lib/skills/departments.ts).
 *
 * Kept in this browser's localStorage only, the same shape
 * components/reorderable-grid.tsx uses for card order — and for the same
 * reason: this is how someone likes their list arranged, not a fact about the
 * business, so regrouping never writes into the company. Client-safe: no node
 * imports. The Skills list and the old workspace share the key space (the
 * absolute SKILL.md path), so filing carries over between them.
 */
export const DEPARTMENTS_KEY = "alacran-skill-departments"

export type DepartmentOverrides = Record<string, string>

/**
 * An override equal to the derived department is deleted rather than stored.
 * Keeps the map to what the user actually changed, so a pack that later
 * recategorises a skill still moves it everywhere the user never intervened —
 * a stored "Marketing" that merely agreed with today's default would pin it
 * forever and look like a bug years later.
 */
export function nextOverrides(
  current: DepartmentOverrides,
  filePath: string,
  department: string,
  derived: string
): DepartmentOverrides {
  const next = { ...current }
  if (department === derived) delete next[filePath]
  else next[filePath] = department
  return next
}

type Storage = Pick<globalThis.Storage, "getItem" | "setItem">
const browserStorage = (): Storage | null => (typeof window === "undefined" ? null : window.localStorage)

/** The saved filing. A hand-edited or half-written value must not take the page down with it. */
export function loadOverrides(storage: Storage | null = browserStorage()): DepartmentOverrides {
  try {
    const parsed: unknown = JSON.parse(storage?.getItem(DEPARTMENTS_KEY) ?? "{}")
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as DepartmentOverrides) : {}
  } catch {
    return {}
  }
}

/** Writes the filing to this browser, and nothing else. */
export function saveOverrides(overrides: DepartmentOverrides, storage: Storage | null = browserStorage()): void {
  try {
    storage?.setItem(DEPARTMENTS_KEY, JSON.stringify(overrides))
  } catch {
    // Private mode, or a full quota. The move still applies for this session.
  }
}

/**
 * Skills grouped by department (an override, keyed by SKILL.md path, over the derived one), groups in `order`, names alphabetical
 * within a group; a department not in `order` goes last. Pure.
 */
export function groupSkills<T extends { name: string; department: string; skillFile: string }>(
  skills: T[],
  overrides: DepartmentOverrides,
  order: string[] = DEPARTMENT_ORDER
): Array<{ department: string; skills: T[] }> {
  const groups = new Map<string, T[]>()
  for (const skill of skills) {
    const department = overrides[skill.skillFile] ?? skill.department
    groups.set(department, [...(groups.get(department) ?? []), skill])
  }
  const rank = (d: string) => (order.includes(d) ? order.indexOf(d) : order.length)
  return [...groups.entries()]
    .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
    .map(([department, list]) => ({ department, skills: list.sort((a, b) => a.name.localeCompare(b.name)) }))
}
