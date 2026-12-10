"use client"

import { useEffect, useState } from "react"
import { RefreshCw } from "lucide-react"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { RELEASE_PAGE_URL } from "@/lib/updates/fetch-latest-release-impl"
import { desktopUpdater, type DesktopUpdater } from "@/lib/updates/desktop-updater"
import { performUpdate, restartApp, getChangelogFeed } from "@/lib/updates/update-actions"
import { waitForServerThenReload } from "@/lib/updates/wait-for-server-then-reload"
import { ALACRAN_OPEN_CHANGELOG_EVENT } from "@/lib/updates/changelog-event"
import type { ChangelogFeed } from "@/lib/updates/changelog-feed"
import { newestRelease, type ChangelogCategory } from "@/lib/updates/parse-changelog"
import { CommandLine } from "@/components/copy-button"

type UpdatePhase = "idle" | "updating" | "restarting" | "error"

/** What's new: the newest release's notes only, and Update when there is one. Mounted once in the layout. */
export function ChangelogModal() {
  const [isOpen, setIsOpen] = useState(false)
  const [feed, setFeed] = useState<ChangelogFeed | null>(null)
  const [loading, setLoading] = useState(false)
  const [phase, setPhase] = useState<UpdatePhase>("idle")
  const [percent, setPercent] = useState<number | null>(null)
  const [error, setError] = useState<{ message: string; manualCommand?: string } | null>(null)
  const [desktop, setDesktop] = useState<DesktopUpdater | null>(null)

  useEffect(() => {
    setDesktop(desktopUpdater())
  }, [])

  // Listen to global open event
  useEffect(() => {
    // The event's detail (a tab, a version to highlight) is from the old window and ignored: there is one release here.
    function handleOpenEvent() {
      setIsOpen(true)
    }

    window.addEventListener(ALACRAN_OPEN_CHANGELOG_EVENT, handleOpenEvent)
    return () => window.removeEventListener(ALACRAN_OPEN_CHANGELOG_EVENT, handleOpenEvent)
  }, [])

  // Fetch changelog feed when opened if not loaded
  useEffect(() => {
    if (isOpen && !feed && !loading) {
      setLoading(true)
      getChangelogFeed()
        .then((data) => setFeed(data))
        .catch(() => {
          // Fallback to fetch API if server action fails
          fetch("/api/changelog")
            .then((res) => res.json())
            .then((data) => setFeed(data))
            .catch(() => setFeed(null))
        })
        .finally(() => setLoading(false))
    }
  }, [isOpen, feed, loading])

  async function handleUpdateAndRestart() {
    setPhase("updating")
    setError(null)

    if (desktop) {
      const stop = desktop.onProgress(setPercent)
      const outcome = await desktop.install()
      stop()
      if (!outcome.ok) {
        setPhase("error")
        setError({ message: outcome.error ?? "The update could not be downloaded." })
        return
      }
      setPhase("restarting")
      return
    }

    const outcome = await performUpdate()
    if (!outcome.ok) {
      setPhase("error")
      setError({ message: outcome.message, manualCommand: outcome.manualCommand })
      return
    }
    setPhase("restarting")
    void restartApp()
    void waitForServerThenReload()
  }

  const entries = newestRelease(feed?.entries ?? [])
  const version = entries[0]?.version ?? feed?.currentVersion
  const date = entries[0]?.date
  const hasUpdate = feed?.hasUpdate ?? false
  const canInstall = Boolean(feed?.canAutoUpdate || desktop)
  const busy = phase === "updating" || phase === "restarting"

  return (
    <Dialog open={isOpen} onOpenChange={setIsOpen}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader className="shrink-0">
          <DialogTitle>What&apos;s new</DialogTitle>
          <DialogDescription>
            {version ? `Version ${version}` : "This version"}
            {date ? ` · ${formatDate(date)}` : ""}
          </DialogDescription>
        </DialogHeader>

        {loading && !feed ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : entries.length === 0 ? (
          <p className="text-sm text-muted-foreground">No notes for this version.</p>
        ) : (
          // The notes scroll; the header and the Update/Close row stay put.
          <ul className="-mx-6 min-h-0 flex-1 space-y-4 overflow-y-auto px-6">
            {entries.map((entry) => (
              <li key={entry.id} className="space-y-1">
                <p className="text-xs font-medium text-muted-foreground">{CATEGORY_LABEL[entry.category]}</p>
                <p className="text-sm font-medium leading-snug">{entry.title}</p>
                {entry.highlights.length > 0 && (
                  <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
                    {entry.highlights.map((h) => (
                      <li key={h}>{h}</li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        )}

        <div className="flex shrink-0 flex-col gap-3 border-t pt-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 text-sm text-muted-foreground" role="status">
            {phase === "restarting" ? (
              "Update installed. Restarting Alacrán…"
            ) : phase === "updating" ? (
              percent !== null ? `Downloading ${percent}%…` : "Downloading the update…"
            ) : phase === "error" && error ? (
              <div className="space-y-1 text-destructive">
                <span>{error.message}</span>
                {error.manualCommand && <CommandLine command={error.manualCommand} />}
              </div>
            ) : hasUpdate ? (
              `Version ${feed?.latestVersion} is available.`
            ) : feed ? (
              "You're up to date."
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {hasUpdate && !canInstall && (
              <Button asChild size="sm">
                <a href={RELEASE_PAGE_URL} target="_blank" rel="noreferrer">
                  Download
                </a>
              </Button>
            )}
            {hasUpdate && canInstall ? (
              <Button type="button" size="sm" onClick={() => void handleUpdateAndRestart()} disabled={busy}>
                {phase === "updating" && <RefreshCw className="size-3.5 animate-spin" />}
                {phase === "updating" ? "Updating…" : "Update and restart"}
              </Button>
            ) : (
              <Button type="button" variant="outline" size="sm" onClick={() => setIsOpen(false)}>
                Close
              </Button>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

const CATEGORY_LABEL: Record<ChangelogCategory, string> = { feature: "New", improvement: "Improved", fix: "Fixed" }

/** "2026-12-10" as "10 December 2026"; anything else as written. */
function formatDate(date: string): string {
  const d = new Date(`${date}T00:00:00`)
  return Number.isNaN(d.getTime()) ? date : d.toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" })
}
