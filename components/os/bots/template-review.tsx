"use client"

import { useState } from "react"
import { Check } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { ColorPicker } from "@/components/os/departments/color-picker"
import type { AiExecutorId } from "@/lib/ai-executors"
import type { AgentChoices } from "@/lib/bots/agent-choice"
import { SOUL_MAX_CHARS, checkBotName, importedSoul, uniqueName } from "@/lib/bots/types"
import { MAX_NAME } from "@/lib/os/departments/rules"
import { cardTitle, type GalleryCard } from "./template-gallery"

export type ReviewDraft = { name: string; color: string; soul: string; skills: string[]; agent: AiExecutorId | null }
export type TemplateCreateResult = { ok: true; slug: string; missingSkills?: string[]; message?: string; retry?: true } | { ok: false; message: string }
export type TemplateActions = {
  fromTemplate: (companyId: string, templateId: string, choices: ReviewDraft) => Promise<TemplateCreateResult>
  fromImported: (companyId: string, skillName: string, choices: { name: string; color: string; agent: AiExecutorId | null }) => Promise<TemplateCreateResult>
}

/** `takenColors`: the company's bots' colours; `takenNames`: their names, so a repeat becomes "Name 2"; a template keeps its own colour unless a bot already wears it. */
export function initialDraft(card: GalleryCard, takenColors: string[], fresh: string, takenNames: string[] = []): ReviewDraft {
  const taken = new Set(takenColors.map((c) => c.toLowerCase()))
  const color = card.kind === "template" && !taken.has(card.template.color) ? card.template.color : fresh
  return card.kind === "template"
    ? { name: uniqueName(card.template.name, takenNames), color, soul: card.template.soul, skills: [...card.template.skills], agent: null }
    : { name: uniqueName(cardTitle(card), takenNames), color, soul: importedSoul(card.skill.name), skills: [card.skill.name], agent: null }
}

/** Confirm: the only place the review step writes anything. */
export async function submitReview(actions: TemplateActions, companyId: string, card: GalleryCard, draft: ReviewDraft): Promise<TemplateCreateResult> {
  const n = checkBotName(draft.name)
  if (!n.ok) return n
  if (card.kind === "imported") return actions.fromImported(companyId, card.skill.name, { name: draft.name, color: draft.color, agent: draft.agent })
  if (draft.soul.length > SOUL_MAX_CHARS) return { ok: false, message: `Keep the instructions to ${SOUL_MAX_CHARS.toLocaleString("en-US")} characters or fewer.` }
  return actions.fromTemplate(companyId, card.template.id, draft)
}

/** What to tell the person after a create that worked only in part. */
export function createdNotes(res: { missingSkills?: string[]; message?: string }): string[] {
  return [
    ...(res.missingSkills?.length ? [`Couldn't switch on: ${res.missingSkills.join(", ")} — you can turn them on later in the bot's Skills tab.`] : []),
    ...(res.message ? [res.message] : []),
  ]
}

/** Ruling 4's review step. Nothing is written until Add bot; Back and Cancel only close it. */
export function TemplateReview({
  card,
  agents,
  initial,
  pending,
  error,
  onConfirm,
  onBack,
}: {
  card: GalleryCard
  agents: AgentChoices
  initial: ReviewDraft
  pending: boolean
  error: string | null
  onConfirm: (draft: ReviewDraft) => void
  onBack: () => void
}) {
  const [draft, setDraft] = useState(initial)
  const set = (patch: Partial<ReviewDraft>) => setDraft((d) => ({ ...d, ...patch }))
  const isTemplate = card.kind === "template"
  const over = draft.soul.length > SOUL_MAX_CHARS
  const agentOptions: Array<{ id: AiExecutorId | "default"; label: string; note?: string | null }> = [
    { id: "default", label: `Use the company default (${agents.defaultLabel})`, note: agents.defaultNote },
    ...agents.eligible,
  ]

  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault()
        onConfirm(draft)
      }}
    >
      <label className="grid gap-1 text-sm">
        <span className="font-medium">Name</span>
        <Input value={draft.name} onChange={(e) => set({ name: e.target.value })} maxLength={MAX_NAME} required />
      </label>
      <div className="grid gap-2 text-sm">
        <span id="review-bot-color" className="font-medium">Colour</span>
        <ColorPicker value={draft.color} onChange={(color) => set({ color })} name="review-bot-color" labelledBy="review-bot-color" />
      </div>
      {isTemplate ? (
        <label className="grid gap-1 text-sm">
          <span className="font-medium">Instructions</span>
          <Textarea value={draft.soul} onChange={(e) => set({ soul: e.target.value })} rows={8} aria-invalid={over || undefined} aria-describedby="review-soul-count" />
          <span id="review-soul-count" className={`text-xs ${over ? "text-destructive" : "text-muted-foreground"}`} >
            {draft.soul.length.toLocaleString("en-US")} / {SOUL_MAX_CHARS.toLocaleString("en-US")}
          </span>
        </label>
      ) : (
        <div className="grid gap-1 text-sm">
          <span className="font-medium">Instructions</span>
          <p className="text-muted-foreground">{draft.soul}</p>
          <p className="text-xs text-muted-foreground">You can change them in the bot&apos;s settings.</p>
        </div>
      )}
      <fieldset className="grid gap-2 text-sm">
        <legend className="mb-2 font-medium">Skills</legend>
        {isTemplate ? (
          card.template.skills.map((s) => (
            <label key={s} className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={draft.skills.includes(s)}
                onChange={(e) => set({ skills: e.target.checked ? [...draft.skills, s] : draft.skills.filter((x) => x !== s) })}
              />
              {s}
            </label>
          ))
        ) : (
          <p>{card.skill.name} (switched on)</p>
        )}
      </fieldset>
      <fieldset className="grid gap-2 text-sm">
        <legend className="mb-2 font-medium">AI for this bot</legend>
        <div className="ai-tiles">
          {agentOptions.map((o) => {
            const on = (draft.agent ?? "default") === o.id
            return (
              <label key={o.id} className="ai-tile cursor-pointer has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2" data-on={on ? "" : undefined}>
                <input type="radio" name="review-bot-agent" value={o.id} checked={on} onChange={() => set({ agent: o.id === "default" ? null : o.id })} className="sr-only" />
                <span className="ai-tile-name">{o.label}</span>
                {o.note ? <span className="ai-tile-status">{o.note}</span> : null}
                {on ? <Check className="ai-tile-check" aria-hidden /> : null}
              </label>
            )
          })}
        </div>
      </fieldset>
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" disabled={pending} onClick={onBack}>Back</Button>
        <Button type="submit" disabled={pending || !draft.name.trim() || over}>{pending ? "Adding…" : "Add bot"}</Button>
      </div>
    </form>
  )
}
