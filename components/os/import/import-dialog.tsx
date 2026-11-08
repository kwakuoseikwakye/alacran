"use client"

import React, { useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { importMcp, importSkills, scanThisMacAction } from "@/lib/import/actions"
import type { ScanResult } from "@/lib/import/scan"
import {
  defaultSkillSelection,
  defaultToolSelection,
  EMPTY_SCAN_TEXT,
  isEmptyScan,
  NEEDS_KEY_NOTE,
  summaryText,
  toolState,
  type ImportSummary,
  type Skipped,
} from "./import-helpers"

export function ImportDialog({
  open,
  onOpenChange,
  onImported,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onImported?: (summary: ImportSummary) => void
}): React.ReactElement {
  const [scan, setScan] = useState<ScanResult | null>(null)
  const [skills, setSkills] = useState<string[]>([])
  const [tools, setTools] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<string | null>(null)
  const startedRef = useRef(false)

  useEffect(() => {
    if (!open || startedRef.current) return
    startedRef.current = true // Strict Mode double-invoke guard
    void scanThisMacAction().then((s) => {
      setScan(s)
      setSkills(defaultSkillSelection(s.skills))
      setTools(defaultToolSelection(s.mcp))
    })
  }, [open])

  const toggle = (list: string[], set: (v: string[]) => void, name: string) =>
    set(list.includes(name) ? list.filter((n) => n !== name) : [...list, name])

  async function bringIn() {
    setBusy(true)
    const skipped: Skipped[] = []
    const notes: string[] = []
    let skillCount = 0
    let toolCount = 0
    if (skills.length) {
      const r = await importSkills(skills)
      if ("imported" in r) {
        skillCount = r.imported.length
        skipped.push(...r.skipped)
      } else skipped.push({ name: "skills", reason: r.message })
    }
    if (tools.length) {
      const r = await importMcp(tools)
      if ("added" in r) {
        toolCount = r.added.length
        skipped.push(...r.skipped)
        notes.push(...r.notes.map((n) => `${n.name}: ${n.note}.`))
      } else skipped.push({ name: "tools", reason: r.message })
    }
    const summary = { skills: skillCount, tools: toolCount, skipped, notes }
    setResult(summaryText(summary))
    setBusy(false)
    onImported?.(summary)
  }

  const bySource = new Map<string, NonNullable<typeof scan>["skills"]>()
  for (const s of scan?.skills ?? []) bySource.set(s.source, [...(bySource.get(s.source) ?? []), s])
  const nothingPicked = skills.length + tools.length === 0

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] w-[calc(100vw-1.5rem)] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Bring in skills from this Mac</DialogTitle>
          <DialogDescription>
            Alacrán makes copies. The originals stay exactly where they are.
          </DialogDescription>
        </DialogHeader>

        {!scan ? (
          <p className="text-sm text-muted-foreground">Looking at this Mac…</p>
        ) : result ? (
          <p className="text-sm" role="status">{result}</p>
        ) : isEmptyScan(scan) ? (
          <p className="text-sm text-muted-foreground">{EMPTY_SCAN_TEXT}</p>
        ) : (
          <div className="space-y-5">
            {[...bySource].map(([source, list]) => (
              <section key={source} className="space-y-2">
                <h3 className="text-sm font-medium">{source}</h3>
                <ul className="space-y-2">
                  {list.map((s) => (
                    <li key={s.name}>
                      <label className="flex items-start gap-3 text-sm">
                        <input
                          type="checkbox"
                          className="mt-1 size-4 shrink-0"
                          disabled={!!s.blocked}
                          checked={skills.includes(s.name)}
                          onChange={() => toggle(skills, setSkills, s.name)}
                        />
                        <span className="min-w-0">
                          <span className="block break-words font-medium">{s.name}</span>
                          {s.blocked ? (
                            <span className="block text-xs text-muted-foreground">Can&apos;t bring this in: {s.blocked}.</span>
                          ) : (
                            s.description && <span className="block text-xs text-muted-foreground">{s.description}</span>
                          )}
                          {s.alsoIn?.length ? (
                            <span className="block text-xs text-muted-foreground">also in {s.alsoIn.join(", ")}</span>
                          ) : null}
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              </section>
            ))}

            {scan.mcp.length > 0 && (
              <section className="space-y-2">
                <h3 className="text-sm font-medium">Tool connections</h3>
                <ul className="space-y-2">
                  {scan.mcp.map((m) => {
                    const st = toolState(m)
                    return (
                      <li key={`${m.source}:${m.name}`}>
                        <label className="flex items-start gap-3 text-sm">
                          {st !== "unsupported" && (
                            <input
                              type="checkbox"
                              className="mt-1 size-4 shrink-0"
                              checked={tools.includes(m.name)}
                              onChange={() => toggle(tools, setTools, m.name)}
                            />
                          )}
                          <span className="min-w-0">
                            <span className="block break-words font-medium">{m.name}</span>
                            <span className="block text-xs text-muted-foreground">
                              {st === "needs-key"
                                ? NEEDS_KEY_NOTE
                                : st === "unsupported"
                                  ? `Not supported yet${m.reason ? `: ${m.reason}` : "."}`
                                  : `From ${m.source}`}
                            </span>
                          </span>
                        </label>
                      </li>
                    )
                  })}
                </ul>
              </section>
            )}
          </div>
        )}

        <DialogFooter>
          {result || (scan && isEmptyScan(scan)) ? (
            <Button onClick={() => onOpenChange(false)}>Done</Button>
          ) : (
            <>
              <Button variant="outline" onClick={() => onOpenChange(false)}>Not now</Button>
              <Button disabled={!scan || busy || nothingPicked} onClick={() => void bringIn()}>
                {busy ? "Bringing them in…" : "Bring them in"}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
