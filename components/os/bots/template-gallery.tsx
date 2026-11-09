"use client"

import { useId, useState } from "react"
import { Search } from "lucide-react"
import { Input } from "@/components/ui/input"
import type { BotTemplate } from "@/lib/bots/templates"

export type LibraryEntry = { name: string; description: string }
export type GalleryCard = { kind: "template"; template: BotTemplate } | { kind: "imported"; skill: LibraryEntry }
export type GalleryChip = "all" | "imported" | string

/** The mockup's chip order; a category only shows when a ready bot is in it. */
const CATEGORY_ORDER = ["Sales", "Marketing", "Support", "HR & People", "Leadership", "Engineering"]

export function galleryChips(templates: BotTemplate[]): string[] {
  const present = new Set(templates.map((t) => t.category))
  return [...CATEGORY_ORDER.filter((c) => present.has(c)), ...[...present].filter((c) => !CATEGORY_ORDER.includes(c))]
}

/** "tidy-notes" → "Tidy notes": a starting name for a bot built around one skill. */
export const skillBotName = (skill: string) => {
  const words = skill.replace(/[-_]+/g, " ").trim()
  return (words.charAt(0).toUpperCase() + words.slice(1)).slice(0, 40)
}

export const cardTitle = (card: GalleryCard) => (card.kind === "template" ? card.template.name : skillBotName(card.skill.name))

/** Ready bots under All and their category; imported skills under All and Imported. Search matches name, purpose and the Try line. */
export function filterGallery(templates: BotTemplate[], library: LibraryEntry[], chip: GalleryChip, query: string): GalleryCard[] {
  const q = query.trim().toLowerCase()
  const hit = (...texts: string[]) => !q || texts.some((t) => t.toLowerCase().includes(q))
  const ready: GalleryCard[] =
    chip === "imported" ? [] : templates.filter((t) => (chip === "all" || t.category === chip) && hit(t.name, t.purpose, t.tryLine)).map((template) => ({ kind: "template", template }))
  const imported: GalleryCard[] =
    chip === "all" || chip === "imported"
      ? library.filter((s) => hit(s.name, skillBotName(s.name), s.description)).map((skill) => ({ kind: "imported", skill }))
      : []
  return [...ready, ...imported]
}

const chipClass =
  "inline-flex cursor-pointer items-center rounded-full border border-os-border px-3 py-1 text-sm has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 data-[on=true]:border-foreground data-[on=true]:bg-os-surface2"

function Card({ card, onPick }: { card: GalleryCard; onPick: () => void }) {
  const id = useId()
  const t = card.kind === "template" ? card.template : null
  const title = cardTitle(card)
  return (
    <button
      type="button"
      onClick={onPick}
      aria-labelledby={`${id}-name`}
      aria-describedby={`${id}-meta ${id}-what ${id}-try`}
      className="grid gap-1.5 rounded-lg border border-os-border p-3 text-left hover:bg-os-surface2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
    >
      <span className="flex items-center gap-2">
        <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ background: t ? t.color : "var(--text-3)" }} />
        <span id={`${id}-name`} className="min-w-0 truncate font-medium">{title}</span>
      </span>
      <span id={`${id}-meta`} className="text-xs text-muted-foreground">{t ? `${t.category} · ${t.skills.length} ${t.skills.length === 1 ? "skill" : "skills"}` : "Imported · 1 skill"}</span>
      <span id={`${id}-what`} className="text-sm">
        {t ? t.purpose : `A bot that uses ${card.kind === "imported" ? card.skill.name : ""}.`}
      </span>
      <span id={`${id}-try`} className="text-sm text-muted-foreground">{t ? `Try: “${t.tryLine}”` : card.kind === "imported" && card.skill.description ? card.skill.description : null}</span>
      <span className="justify-self-end text-sm font-medium" aria-hidden>Add</span>
    </button>
  )
}

/** The New bot gallery: ready bots, one card per imported skill, and the plain name-and-colour bot. */
export function TemplateGallery({
  templates,
  library,
  onPick,
  onBlank,
}: {
  templates: BotTemplate[]
  library: LibraryEntry[]
  onPick: (card: GalleryCard) => void
  onBlank: () => void
}) {
  const [query, setQuery] = useState("")
  const [chip, setChip] = useState<GalleryChip>("all")
  const cards = filterGallery(templates, library, chip, query)
  const chips: Array<{ id: GalleryChip; label: string }> = [
    { id: "all", label: "All" },
    ...galleryChips(templates).map((c) => ({ id: c, label: c })),
    { id: "imported", label: "Imported" },
  ]

  return (
    <div className="grid gap-4">
      <label className="relative block">
        <span className="sr-only">Search ready bots</span>
        <Search aria-hidden className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search ready bots" className="pl-8" />
      </label>
      <div className="flex flex-wrap gap-2">
        {/* Native radios: arrow keys move between chips. */}
        <div role="radiogroup" aria-label="Show" className="contents">
          {chips.map((c) => (
            <label key={c.id} className={chipClass} data-on={chip === c.id}>
              <input type="radio" name="bot-gallery-chip" value={c.id} checked={chip === c.id} onChange={() => setChip(c.id)} className="sr-only" />
              {c.label}
            </label>
          ))}
        </div>
        <button type="button" onClick={onBlank} className="inline-flex items-center rounded-full border border-dashed border-os-border px-3 py-1 text-sm hover:bg-os-surface2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">
          Blank bot
        </button>
      </div>
      {cards.length ? (
        <div className="grid gap-3 sm:grid-cols-2">
          {cards.map((card) => (
            <Card key={card.kind === "template" ? card.template.id : `skill:${card.skill.name}`} card={card} onPick={() => onPick(card)} />
          ))}
        </div>
      ) : (
        <p role="status" className="text-sm text-muted-foreground">
          {chip === "imported" && !query.trim() ? "Nothing imported yet. Skills you bring in from this computer show up here." : "Nothing matches that. Try another word, or start a blank bot."}
        </p>
      )}
    </div>
  )
}
