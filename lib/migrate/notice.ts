import { readFile } from "node:fs/promises"
import { getRegisteredCompanies } from "../companies-registry"
import { dataPath } from "../data-dir"
import type { MoveOutcome, MoveSkipReason } from "./move-companies"
import type { StripResult } from "./strip-operating-guide"

export type MigrationNotice = {
  moved: { name: string; to: string }[]
  stayed: { name: string; reason: string }[]
  guideIssues: { name: string; reason: string }[]
}

const COULDNT_FINISH = "we couldn't finish, but it still works where it is"
// A total Record: a new MoveSkipReason fails tsc until it has a plain sentence.
const REASON: Record<Exclude<MoveSkipReason, "not-under-old-folder">, string> = {
  "has-worktrees": "it's used by other copies of the project",
  "run-in-progress": "it was busy, so we'll try again next time",
  "target-exists": "a folder with that name already exists",
  "different-disk": "it's on a different disk",
  "old-folder-is-a-repo": "your Alacran folder is a code project, so nothing was moved",
  "git-timeout": COULDNT_FINISH,
  "out-of-time": COULDNT_FINISH,
  "rename-failed": COULDNT_FINISH,
  "moved-registry-pending": COULDNT_FINISH,
}
// `stripped`/`absent` say nothing; `busy` is retried silently.
const GUIDE_ISSUES: StripResult[] = ["dirty", "unreadable", "commit-failed"]

export async function readMigrationNotice(
  deps: { markerPath?: string; registryPath?: string } = {},
): Promise<MigrationNotice | null> {
  let marker: { outcomes?: MoveOutcome[]; guide?: Record<string, StripResult> }
  try {
    marker = JSON.parse(await readFile(deps.markerPath ?? dataPath("migration-1.0.json"), "utf-8"))
    if (!marker || !Array.isArray(marker.outcomes)) return null
  } catch {
    return null
  }
  const names = new Map((await getRegisteredCompanies(deps.registryPath)).map((c) => [c.id, c.name]))
  const nameOf = (id: string) => names.get(id) ?? "One of your companies"
  const notice: MigrationNotice = { moved: [], stayed: [], guideIssues: [] }
  for (const o of marker.outcomes) {
    if (o?.skipped === "not-under-old-folder") continue
    if (o?.skipped) notice.stayed.push({ name: nameOf(o.id), reason: REASON[o.skipped] ?? COULDNT_FINISH })
    else if (o?.to) notice.moved.push({ name: nameOf(o.id), to: o.to })
  }
  for (const [id, result] of Object.entries(marker.guide ?? {})) {
    if (GUIDE_ISSUES.includes(result)) notice.guideIssues.push({ name: nameOf(id), reason: "harmless" })
  }
  return notice.moved.length || notice.stayed.length || notice.guideIssues.length ? notice : null
}

export function noticeLines(n: MigrationNotice): string[] {
  const lines: string[] = []
  if (n.moved.length) lines.push(`We moved ${n.moved.length} ${n.moved.length === 1 ? "company" : "companies"} into Alacrán's private folder.`)
  else if (n.stayed.length) lines.push("Your companies stayed where they were.")
  for (const s of n.stayed) lines.push(`${s.name} stayed where it was: ${s.reason}.`)
  if (n.guideIssues.length) lines.push("A few old Alacrán notes couldn't be tidied. They're harmless.")
  return lines
}
