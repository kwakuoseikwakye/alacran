import type { ModelOption } from "./catalog"

/** Thinking levels in the order the picker shows them; a level an agent reports that isn't here goes after, as reported. */
export const EFFORT_ORDER = ["minimal", "low", "medium", "high", "xhigh", "max"]
const DASHED = new RegExp(`^(.+)-(${EFFORT_ORDER.join("|")})$`, "i")

/**
 * Codex and Antigravity report each thinking level as a model of its own: `gpt-6-luna[high]`, `gemini-helium-high`
 * (measured 2026-12-21). The model and its level, or null for an id carrying none. The bracket form takes any word;
 * the dash form only a known level, so `claude-sonnet-4-6` or `gemini-4-flash` is never split.
 */
export function splitEffort(id: string): { model: string; effort: string } | null {
  const m = /^(.+)\[(\w+)\]$/.exec(id) ?? DASHED.exec(id)
  return m ? { model: m[1], effort: m[2].toLowerCase() } : null
}

const rank = (e: string) => (EFFORT_ORDER.includes(e) ? EFFORT_ORDER.indexOf(e) : EFFORT_ORDER.length)

/**
 * One row per model with its levels as `efforts`, the way Claude Code reports them, so every agent's menu has the
 * same Model row and Thinking control. A level on its own, or a family whose plain id is also listed, stays as reported.
 */
export function groupEfforts(models: ModelOption[]): ModelOption[] {
  const family = (base: string) => models.filter((o) => o.efforts.length === 0 && splitEffort(o.id)?.model === base)
  const seen = new Set<string>()
  return models.flatMap((m) => {
    const split = m.efforts.length === 0 ? splitEffort(m.id) : null
    const members = split ? family(split.model) : []
    if (!split || members.length < 2 || models.some((o) => o.id === split.model)) return [m]
    if (seen.has(split.model)) return []
    seen.add(split.model)
    const efforts = [...new Set(members.map((o) => splitEffort(o.id)!.effort))].sort((a, b) => rank(a) - rank(b))
    return [{ ...m, id: split.model, label: m.label.replace(/\s*\([^)]*\)\s*$/, "") || split.model, efforts }]
  })
}

/**
 * The id to hand the agent for a chosen model and level: the reported variant of a grouped model, else the id as
 * chosen, which is what a choice saved before grouping already is (`gpt-6-luna[low]`).
 */
export function variantId(reported: string[], model: string, effort: string | undefined): string {
  if (reported.includes(model)) return model
  const variants = reported.filter((id) => splitEffort(id)?.model === model)
  return variants.find((id) => splitEffort(id)!.effort === (effort ?? "high")) ?? variants[0] ?? model
}
