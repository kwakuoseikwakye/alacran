"use client"

import { useState } from "react"
import { ChevronDown } from "lucide-react"
import { DropdownMenu } from "radix-ui"
import { useAdvancedMode } from "@/components/advanced-only"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { LEVEL_LABEL, type Level } from "@/lib/chat-engine/types"
import { BUSY_TIP } from "./agent-picker"
import { Tip } from "@/components/os/tip"

export const FULL_ACCESS_WARNED_KEY = "alacran.fullAccessWarned"
export const FULL_ACCESS_WARNING =
  "Full access lets your assistant change files in this company's folder without asking. Commands, the company memory, and anything after it reads someone else's words still ask. Turn it on?"

/** Whether the person has seen the Full access warning. Read on a click, never during render. */
function warned(): boolean {
  try {
    return window.localStorage.getItem(FULL_ACCESS_WARNED_KEY) === "1"
  } catch {
    return false
  }
}
function rememberWarned() {
  try {
    window.localStorage.setItem(FULL_ACCESS_WARNED_KEY, "1")
  } catch {
    // Storage off: the warning shows again next time, which is the safe direction.
  }
}

/** The levels this pill lists: what the agent offers, with Full access only in Advanced mode. */
export const shownLevels = (offered: Level[], advanced: boolean) => offered.filter((l) => l !== "full-access" || advanced)

/**
 * How much the assistant may do without asking, for this chat. Lists only the levels verified on the chat's agent
 * (`offered`); Full access also needs Advanced mode, and the first time it is chosen it asks first.
 */
export function LevelPill({ level, offered, busy, onChange }: { level: Level; offered: Level[]; busy: boolean; onChange: (l: Level) => void }) {
  // Starts off on the server and the first render, then reads the setting in an effect (the hydration rule).
  const advanced = useAdvancedMode()
  const [open, setOpen] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const choose = (next: Level) => {
    if (next === level) return
    if (next === "full-access" && !warned()) return setConfirming(true)
    onChange(next)
  }
  return (
    <>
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
          <LevelMenu level={level} levels={shownLevels(offered, advanced)} onChoose={choose} />
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Turn on Full access?</AlertDialogTitle>
            <AlertDialogDescription>{FULL_ACCESS_WARNING}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                rememberWarned()
                onChange("full-access")
              }}
            >
              Turn on
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

/** What a level means, as a hover title on its menu row. */
export const LEVEL_TITLE: Partial<Record<Level, string>> = {
  "auto-edits": "Auto: works like your terminal; finished jobs save themselves",
  ask: "Ask: you approve each step",
}

/** The menu's rows: presentational, so a test renders it without a portal. */
export function LevelMenu({ level, levels, onChoose }: { level: Level; levels: Level[]; onChoose: (l: Level) => void }) {
  return (
    <DropdownMenu.Content className="glass-menu ai-menu" align="end" sideOffset={6} collisionPadding={8}>
      <DropdownMenu.Label className="ai-menu-label">Approvals</DropdownMenu.Label>
      <DropdownMenu.RadioGroup value={level} onValueChange={(v) => onChoose(v as Level)}>
        {levels.map((l) => (
          <DropdownMenu.RadioItem key={l} value={l} className="glass-menu-item ai-menu-item" title={LEVEL_TITLE[l]}>
            <span className="ai-menu-name">{LEVEL_LABEL[l]}</span>
          </DropdownMenu.RadioItem>
        ))}
      </DropdownMenu.RadioGroup>
    </DropdownMenu.Content>
  )
}
