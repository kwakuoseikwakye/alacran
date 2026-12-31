"use client"

import { useState } from "react"
import { Check, ChevronDown } from "lucide-react"
import { DropdownMenu } from "radix-ui"
import { LEVEL_LABEL, type Level } from "@/lib/chat-engine/types"
import { BUSY_TIP } from "./agent-picker"
import { Tip } from "@/components/os/tip"

/**
 * How much the assistant may do without asking, for this chat. Lists only the levels verified on the chat's agent
 * (`offered`), each with what it means under its name, so choosing one needs no second question.
 */
export function LevelPill({ level, offered, busy, onChange }: { level: Level; offered: Level[]; busy: boolean; onChange: (l: Level) => void }) {
  const [open, setOpen] = useState(false)
  return (
      <DropdownMenu.Root open={open && !busy} onOpenChange={(o) => setOpen(busy ? false : o)}>
        <Tip text={busy ? BUSY_TIP : "Approvals: how much the AI may do before it asks you"}>
          <DropdownMenu.Trigger asChild>
            <button type="button" className="ai-chip-btn level-pill" aria-label={`Approvals: ${LEVEL_LABEL[level]}`} aria-disabled={busy || undefined}>
              {/* A phone has room for one word beside the message ("Approve for me" → "Approve"): the full name in aria-label. */}
              <span className="level-pill-full">{LEVEL_LABEL[level]}</span>
              <span className="level-pill-short">{LEVEL_LABEL[level].split(/[\s-]/)[0]}</span>
              <ChevronDown aria-hidden />
            </button>
          </DropdownMenu.Trigger>
        </Tip>
        <DropdownMenu.Portal>
          <LevelMenu level={level} levels={offered} onChoose={(l) => l !== level && onChange(l)} />
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
  )
}

/** What a level means, under its name in the menu. */
export const LEVEL_MEANS: Record<Level, string> = {
  "full-access": "Works like your Terminal: runs commands, opens files and uses your tools and apps without asking",
  "auto-edits": "Works on its own, and asks before the riskier steps",
  "approve-for-me": "The AI checks each step for you",
  ask: "You approve each step",
}

/** The menu's rows: presentational, so a test renders it without a portal. */
export function LevelMenu({ level, levels, onChoose }: { level: Level; levels: Level[]; onChoose: (l: Level) => void }) {
  return (
    <DropdownMenu.Content className="glass-menu ai-menu" align="end" sideOffset={6} collisionPadding={8}>
      <DropdownMenu.Label className="ai-menu-label">Approvals</DropdownMenu.Label>
      <DropdownMenu.RadioGroup value={level} onValueChange={(v) => onChoose(v as Level)}>
        {levels.map((l) => (
          <DropdownMenu.RadioItem key={l} value={l} className="glass-menu-item ai-menu-item">
            <span className="ai-menu-name">{LEVEL_LABEL[l]}</span>
            {l === level ? <Check aria-hidden className="agent-picker-check" /> : null}
            <span className="agent-picker-sub">{LEVEL_MEANS[l]}</span>
          </DropdownMenu.RadioItem>
        ))}
      </DropdownMenu.RadioGroup>
    </DropdownMenu.Content>
  )
}
