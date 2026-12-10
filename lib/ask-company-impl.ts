import path from "node:path"
import { readFile, readdir } from "node:fs/promises"
import yaml from "yaml"
import { dataPath } from "./data-dir"
import { departmentLabels, distillCompanySummary } from "./assistant/gather-all-companies"

export type ReadFileFn = (path: string, encoding: "utf-8") => Promise<string>
export type ReadDirFn = (dirPath: string) => Promise<string[]>

const defaultReadFile: ReadFileFn = (p) => readFile(p, "utf-8")
const defaultReadDir: ReadDirFn = async (p) => {
  try {
    return await readdir(p)
  } catch {
    return []
  }
}

/**
 * The memory every question carries, under a fixed budget.
 *
 * Pre-read in Node so a single-company question answers in one fast turn. It
 * used to paste whole files — this repo's HANDOFF.md alone is ~104 KB, ~26k
 * tokens, on every question, growing forever. Each tier is now capped and the
 * total is held to MEMORY_BUDGET_CHARS, highest-value first:
 *   1. the company card (summary or company file, with a staleness note)
 *   2. what happened recently (the latest HANDOFF entry, the newest session note)
 *   3. notes that match this question (local keyword search — no tokens spent)
 *   4. live numbers, then recent decision/retro excerpts
 * Anything else stays on disk; the agent can still read a file if it must.
 */
export const MEMORY_BUDGET_CHARS = 12_000

export async function gatherSingleCompanyContext(
  rootPath: string,
  readFileFn: ReadFileFn = defaultReadFile,
  readDirFn: ReadDirFn = defaultReadDir,
  options: { question?: string; now?: Date } = {}
): Promise<string> {
  const tiers: Array<{ priority: number; text: string }> = []
  const sections = { push: (text: string) => tiers.push({ priority: 4, text }) }
  const add = (priority: number, text: string) => tiers.push({ priority, text })
  const now = options.now ?? new Date()
  const alreadyIncluded = new Set<string>()

  // 1. Company card: summary, else the company file — with how old it is.
  try {
    const summary = await readFileFn(path.join(rootPath, "docs/company-summary.md"), "utf-8")
    if (summary.trim()) {
      add(1, `## docs/company-summary.md\n${distillCompanySummary(summary)}${stalenessNote(summary, now)}`)
    }
  } catch {
    try {
      const ontology = await readFileFn(path.join(rootPath, "definitions/ontology/company.yaml"), "utf-8")
      if (ontology.trim()) {
        add(1, `## definitions/ontology/company.yaml\n${capText(ontology.trim(), 2_500)}${stalenessNote(ontology, now)}`)
      }
    } catch {
      /* ignore */
    }
  }

  // 2. What happened recently: the latest HANDOFF entry, not the whole log.
  try {
    const handoff = await readFileFn(path.join(rootPath, "HANDOFF.md"), "utf-8")
    if (handoff.trim()) add(2, `## HANDOFF.md (latest entry)\n${latestHandoffEntry(handoff)}`)
  } catch {
    /* ignore */
  }

  try {
    const sessions = await readDirFn(path.join(rootPath, "notes/company/sessions"))
    const mdFiles = sessions.filter((f) => f.endsWith(".md")).sort().reverse()
    if (mdFiles.length > 0) {
      const note = await readFileFn(path.join(rootPath, "notes/company/sessions", mdFiles[0]), "utf-8")
      if (note.trim()) {
        add(2, `## notes/company/sessions/${mdFiles[0]}\n${capText(note.trim(), 1_500)}`)
        alreadyIncluded.add(`notes/company/sessions/${mdFiles[0]}`)
      }
    }
  } catch {
    /* ignore */
  }

  // The latest digest stands in for older sessions: one short read of the
  // past week instead of every note from it.
  try {
    const digests = (await readDirFn(path.join(rootPath, "notes/company/digests"))).filter((f) => f.endsWith(".md")).sort().reverse()
    if (digests.length > 0) {
      const digest = await readFileFn(path.join(rootPath, "notes/company/digests", digests[0]), "utf-8")
      if (digest.trim()) {
        add(3, `## notes/company/digests/${digests[0]}\n${capText(digest.trim(), 1_200)}`)
        alreadyIncluded.add(`notes/company/digests/${digests[0]}`)
      }
    }
  } catch {
    /* ignore */
  }

  // 3. Notes that match this question, found locally.
  if (options.question) {
    const hits = await findRelevantNotes(rootPath, options.question, readFileFn, readDirFn, alreadyIncluded)
    if (hits.length > 0) {
      add(3, `## Notes that match this question\n${hits.map((h) => `### ${h.path}\n${h.snippet}`).join("\n\n")}`)
    }
  }

  // 4. Most recent decisions (up to 3)
  try {
    const decisions = await readDirFn(path.join(rootPath, "docs/decisions"))
    const mdDecisions = decisions.filter((f) => f.endsWith(".md") && !f.toLowerCase().startsWith("readme")).sort().reverse().slice(0, 3)
    for (const file of mdDecisions) {
      try {
        const dec = await readFileFn(path.join(rootPath, "docs/decisions", file), "utf-8")
        if (dec.trim()) add(5, `## docs/decisions/${file}\n${dec.trim().slice(0, 500)}`)
      } catch {
        /* ignore */
      }
    }
  } catch {
    /* ignore */
  }

  // 5. Most recent milestone retrospective
  try {
    const retros = await readDirFn(path.join(rootPath, "docs/retros"))
    const mdRetros = retros.filter((f) => f.endsWith(".md") && !f.toLowerCase().startsWith("readme")).sort().reverse().slice(0, 1)
    if (mdRetros.length > 0) {
      try {
        const retro = await readFileFn(path.join(rootPath, "docs/retros", mdRetros[0]), "utf-8")
        if (retro.trim()) add(5, `## docs/retros/${mdRetros[0]}\n${retro.trim().slice(0, 500)}`)
      } catch {
        /* ignore */
      }
    }
  } catch {
    /* ignore */
  }

  // 6. Live Operational Records & Metrics
  try {
    const opsLines: string[] = []

    // Ledger balance
    try {
      const raw = await readFileFn(path.join(rootPath, "records", "finances", "transactions.yaml"), "utf-8")
      const parsed = yaml.parse(raw)
      if (parsed && Array.isArray(parsed.records) && parsed.records.length > 0) {
        let inc = 0, exp = 0
        for (const t of parsed.records) {
          if (t.type === "income") inc += Number(t.amount || 0)
          else if (t.type === "expense") exp += Number(t.amount || 0)
        }
        opsLines.push(`Ledger Balance: $${(inc - exp).toLocaleString()} ($${inc.toLocaleString()} income, $${exp.toLocaleString()} expense)`)
      }
    } catch {
      /* ignore */
    }

    // Active pipeline
    try {
      const raw = await readFileFn(path.join(rootPath, "records", "funnel", "leads.yaml"), "utf-8")
      const parsed = yaml.parse(raw)
      if (parsed && Array.isArray(parsed.records) && parsed.records.length > 0) {
        const active = parsed.records.filter((l: { stage?: string; value?: number }) => l.stage !== "lost")
        const val = active.reduce((sum: number, l: { stage?: string; value?: number }) => sum + Number(l.value || 0), 0)
        opsLines.push(`Pipeline: $${val.toLocaleString()} across ${active.length} active deal(s)`)
      }
    } catch {
      /* ignore */
    }

    // Social / audience
    try {
      const raw = await readFileFn(path.join(rootPath, "records", "social", "snapshots.yaml"), "utf-8")
      const parsed = yaml.parse(raw)
      if (parsed && Array.isArray(parsed.records) && parsed.records.length > 0) {
        const latest = parsed.records[parsed.records.length - 1]
        if (typeof latest?.totalFollowers === "number") {
          opsLines.push(`Audience: ${latest.totalFollowers.toLocaleString()} followers`)
        }
      }
    } catch {
      try {
        const raw = await readFileFn(path.join(rootPath, "records", "social", "accounts.yaml"), "utf-8")
        const parsed = yaml.parse(raw)
        if (parsed && Array.isArray(parsed.records)) {
          const total = parsed.records.reduce((sum: number, a: { followers?: number }) => sum + Number(a.followers || 0), 0)
          opsLines.push(`Audience: ${total.toLocaleString()} followers`)
        }
      } catch {
        /* ignore */
      }
    }

    // Content items
    try {
      const raw = await readFileFn(path.join(rootPath, "records", "content", "items.yaml"), "utf-8")
      const parsed = yaml.parse(raw)
      if (parsed && Array.isArray(parsed.records)) {
        opsLines.push(`Content: ${parsed.records.length} item(s)`)
      }
    } catch {
      /* ignore */
    }

    // Discovered departments
    try {
      const recs = await readDirFn(path.join(rootPath, "records"))
      const depts = recs.filter((e) => !e.startsWith(".") && !e.includes("."))
      if (depts.length > 0) {
        const labels = await departmentLabels(rootPath, depts, (p) => readFileFn(p, "utf-8"))
        opsLines.push(`Departments: ${labels.join(", ")}`)
      }
    } catch {
      /* ignore */
    }

    if (opsLines.length > 0) {
      sections.push(`## Live Operational Records & Metrics\n${opsLines.map((l) => `- ${l}`).join("\n")}`)
    }
  } catch {
    /* ignore */
  }

  return withinBudget(tiers, MEMORY_BUDGET_CHARS)
}

/** Highest-priority tiers first; whatever doesn't fit is left on disk. */
export function withinBudget(tiers: Array<{ priority: number; text: string }>, budget: number): string {
  const ordered = [...tiers].sort((a, b) => a.priority - b.priority)
  const kept: string[] = []
  let used = 0
  for (const { text } of ordered) {
    const room = budget - used - (kept.length > 0 ? 2 : 0)
    if (room <= 200) break
    const piece = text.length <= room ? text : `${text.slice(0, room - 1)}…`
    kept.push(piece)
    used += piece.length + (kept.length > 1 ? 2 : 0)
  }
  return kept.join("\n\n")
}

function capText(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`
}

/** HANDOFF.md is appended to under `## ` headings; only the last one is current. */
export function latestHandoffEntry(handoff: string, max = 2_000): string {
  const text = handoff.trim()
  const starts = [...text.matchAll(/^## /gm)].map((m) => m.index ?? 0)
  const latest = starts.length > 0 ? text.slice(starts[starts.length - 1]) : text
  return capText(latest.trim(), max)
}

/**
 * A company card nobody has touched for months is still presented as fact. The
 * newest date the file carries (frontmatter `updated:` or any YYYY-MM-DD) says
 * how old it is; past 60 days the card says so, so the answer can hedge.
 */
export function stalenessNote(text: string, now: Date): string {
  const dates = [...text.matchAll(/\b(20\d{2})-(\d{2})-(\d{2})\b/g)]
    .map((m) => Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])))
    .filter((t) => !Number.isNaN(t) && t <= now.getTime())
  if (dates.length === 0) return ""
  const days = Math.floor((now.getTime() - Math.max(...dates)) / 86_400_000)
  return days > 60 ? `\n(Last updated ${days} days ago; parts of this may be out of date. Say so if it matters to the answer.)` : ""
}

const STOPWORDS = new Set(
  "what when where which while with that this than then them they their there these those have from about would could should does your yours into over just like want need know tell show give make company business please".split(" ")
)
const SEARCH_DIRS = ["notes/company/sessions", "notes/company/digests", "notes/company", "notes", "docs/decisions", "docs/retros"]

/**
 * Local keyword search over the company's notes and decisions: the memory can
 * grow without every question paying for all of it. Plain term counting — no
 * index to keep in sync, no tokens, and fast at the size a company's notes are.
 */
export async function findRelevantNotes(
  rootPath: string,
  question: string,
  readFileFn: ReadFileFn = defaultReadFile,
  readDirFn: ReadDirFn = defaultReadDir,
  exclude: Set<string> = new Set(),
  limit = 3
): Promise<Array<{ path: string; snippet: string }>> {
  const terms = [...new Set(question.toLowerCase().split(/[^a-z0-9]+/))].filter((t) => t.length >= 4 && !STOPWORDS.has(t))
  if (terms.length === 0) return []
  const scored: Array<{ path: string; score: number; text: string }> = []
  for (const dir of SEARCH_DIRS) {
    const files = (await readDirFn(path.join(rootPath, dir))).filter((f) => f.endsWith(".md")).slice(0, 300)
    for (const file of files) {
      const rel = `${dir}/${file}`
      if (exclude.has(rel) || scored.some((s) => s.path === rel)) continue
      let text: string
      try {
        text = await readFileFn(path.join(rootPath, rel), "utf-8")
      } catch {
        continue
      }
      const lower = text.toLowerCase()
      let score = 0
      for (const term of terms) {
        const count = lower.split(term).length - 1
        score += Math.min(count, 5) + (file.toLowerCase().includes(term) ? 3 : 0)
      }
      if (score > 0) scored.push({ path: rel, score, text })
    }
  }
  return scored
    .sort((a, b) => b.score - a.score || b.path.localeCompare(a.path))
    .slice(0, limit)
    .map(({ path: rel, text }) => {
      const lower = text.toLowerCase()
      const at = Math.max(0, Math.min(...terms.map((t) => lower.indexOf(t)).filter((i) => i >= 0)) - 150)
      return { path: rel, snippet: capText(text.slice(at, at + 600).trim(), 600) }
    })
}

/** Where the cross-company assistant runs, and any agent that can't be held
 *  to read-only: an empty folder, so there is nothing in reach to change. */
export function assistantWorkspaceDir(): string {
  return dataPath("assistant-workspace")
}

export { asEnvelopeResult } from "./assistant/voice-envelope"
