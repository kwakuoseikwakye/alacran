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
  keyOf,
  namesOf,
  NEEDS_KEY_NOTE,
  noteLines,
  reasonLine,
  runImport,
  SCAN_FAILED_TEXT,
  skippedLines,
  summaryText,
  toolState,
  type ImportSummary,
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
  const [scanFailed, setScanFailed] = useState(false)
  const [skills, setSkills] = useState<string[]>([])
  const [tools, setTools] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [summary, setSummary] = useState<ImportSummary | null>(null)
  const [error, setError] = useState<string | null>(null)
  const startedRef = useRef(false)

  function runScan() {
    setScan(null)
    setScanFailed(false)
    scanThisMacAction().then(
      (s) => {
        setScan(s)
        setSkills(defaultSkillSelection(s.skills))
        setTools(defaultToolSelection(s.mcp))
      },
      () => setScanFailed(true)
    )
  }

  useEffect(() => {
    if (!open || startedRef.current) return
    startedRef.current = true // Strict Mode double-invoke guard
    runScan()
  }, [open])

  const toggle = (list: string[], set: (v: string[]) => void, key: string) =>
    set(list.includes(key) ? list.filter((n) => n !== key) : [...list, key])

  async function bringIn() {
    setBusy(true)
    setError(null)
    try {
      const r = await runImport(namesOf(skills), namesOf(tools), { importSkills, importMcp })
      if ("error" in r) {
        setError(r.error) // keep the list so they can retry
        return
      }
      setSummary(r.summary)
      onImported?.(r.summary)
    } finally {
      setBusy(false)
    }
  }

  const bySource = new Map<string, NonNullable<typeof scan>["skills"]>()
  for (const s of scan?.skills ?? []) bySource.set(s.source, [...(bySource.get(s.source) ?? []), s])
  const nothingPicked = skills.length + tools.length === 0

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] w-[calc(100vw-1.5rem)] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Bring in skills from this computer</DialogTitle>
          <DialogDescription>
            Alacrán makes copies. The originals stay exactly where they are.
          </DialogDescription>
        </DialogHeader>

        {scanFailed ? (
          <p className="text-sm text-muted-foreground">{SCAN_FAILED_TEXT}</p>
        ) : !scan ? (
          <p className="text-sm text-muted-foreground">Looking at this Mac…</p>
        ) : summary ? (
          <div className="space-y-2 text-sm" role="status">
            <p>{summaryText(summary)}</p>
            {[...skippedLines(summary), ...noteLines(summary)].length > 0 && (
              <ul className="list-disc space-y-1 pl-5 text-xs text-muted-foreground">
                {[...skippedLines(summary), ...noteLines(summary)].map((l) => (
                  <li key={l}>{l}</li>
                ))}
              </ul>
            )}
          </div>
        ) : isEmptyScan(scan) ? (
          <p className="text-sm text-muted-foreground">{EMPTY_SCAN_TEXT}</p>
        ) : (
          <div className="space-y-5">
            {[...bySource].map(([source, list], i) => (
              // An index id, not the label: aria-labelledby is a space-separated id
              // list, so "imp-Claude (synced)" named the region "Claude".
              <section key={source} className="space-y-2" aria-labelledby={`imp-src-${i}`}>
                <h3 id={`imp-src-${i}`} className="text-sm font-medium">{source}</h3>
                <ul className="space-y-2">
                  {list.map((s) => (
                    <li key={keyOf(s.source, s.name)}>
                      <label className="flex items-start gap-3 text-sm">
                        <input
                          type="checkbox"
                          className="mt-1 size-4 shrink-0"
                          disabled={!!s.blocked}
                          checked={skills.includes(keyOf(s.source, s.name))}
                          onChange={() => toggle(skills, setSkills, keyOf(s.source, s.name))}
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
                      <li key={keyOf(m.source, m.name)}>
                        <label className="flex items-start gap-3 text-sm">
                          {st !== "unsupported" ? (
                            <input
                              type="checkbox"
                              className="mt-1 size-4 shrink-0"
                              checked={tools.includes(keyOf(m.source, m.name))}
                              onChange={() => toggle(tools, setTools, keyOf(m.source, m.name))}
                            />
                          ) : (
                            <span className="mt-1 size-4 shrink-0" aria-hidden />
                          )}
                          <span className="min-w-0">
                            <span className="block break-words font-medium">{m.name}</span>
                            <span className="block text-xs text-muted-foreground">
                              {st === "needs-key"
                                ? NEEDS_KEY_NOTE
                                : st === "unsupported"
                                  ? reasonLine(m)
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

        {error && <p className="text-sm text-destructive" role="alert">{error}</p>}

        <DialogFooter>
          {scanFailed ? (
            <Button onClick={runScan}>Try again</Button>
          ) : summary || (scan && isEmptyScan(scan)) ? (
            <Button onClick={() => onOpenChange(false)}>Done</Button>
          ) : (
            <>
              <Button variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>Not now</Button>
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
