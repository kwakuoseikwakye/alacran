"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { AtSign, ChevronDown, ChevronRight, File, Folder, X } from "lucide-react"
import { listFolder } from "@/lib/file-ops"
import type { FolderEntry } from "@/lib/file-ops-impl"
import { useDrawer } from "@/components/os/drawer"
import { openTab } from "./open-files"

/** Read again this often while the panel is open, so what the agent writes appears as it writes it. */
export const FILES_REFRESH_MS = 3000

/** A file picked in the panel, to the chat beside it, which puts `@<path>` in its message box. One page, one module. */
const mentionListeners = new Set<(rel: string) => void>()
export function onMention(listener: (rel: string) => void): () => void {
  mentionListeners.add(listener)
  return () => void mentionListeners.delete(listener)
}
export const emitMention = (rel: string) => mentionListeners.forEach((listener) => listener(rel))

/** A path relative to the company folder, from an entry's real path and the real path of the folder it was listed in. */
export function relativeTo(root: string, entryPath: string): string {
  return entryPath.startsWith(`${root}/`) ? entryPath.slice(root.length + 1) : entryPath
}

/** `@notes/plan.md ` added to what is typed, with a space before it unless the box is empty or already ends in one. */
export function withMention(draft: string, rel: string): string {
  return `${draft && !/\s$/.test(draft) ? `${draft} ` : draft}@${rel} `
}

type Listing = FolderEntry[] | { error: string }

/** The tree as it was last shown, so the drawer goes on where it was when another chat opens. */
let last: { companyRoot: string; listings: Record<string, Listing>; open: string[]; realRoot: string | null } | null = null

/**
 * The company's folder beside the chat (`?files=1`), the way the Skills list opens: a tree that reads itself again
 * every few seconds while open, so a file the agent creates or deletes shows up without a reload. Clicking a file
 * opens it as a tab in the toolbar, where it can be edited (file-tabs.tsx, owner 2026-12-23); the `@` beside it puts
 * `@<its path>` in the message box. Creating, moving and deleting stay the agent's job, or the Files page's.
 *
 * Every read goes through `listFolder`, so it is confined to a company Alacrán manages, like every other listing.
 */
export function FilesPanel({ companyRoot, companyName, closeHref }: { companyRoot: string; companyName: string; closeHref: string }) {
  const headingRef = useRef<HTMLHeadingElement>(null)
  const kept = useDrawer(`files:${companyRoot}`, headingRef)
  const before = kept && last?.companyRoot === companyRoot ? last : null
  const [listings, setListings] = useState<Record<string, Listing>>(before?.listings ?? {})
  const [open, setOpen] = useState<string[]>(before?.open ?? [])
  // The root's real path, learned from its first entry: entries carry real paths, and the company's may be a link.
  const [realRoot, setRealRoot] = useState<string | null>(before?.realRoot ?? null)
  const router = useRouter()

  const read = useCallback(async (dir: string) => {
    const result = await listFolder(dir).catch(() => ({ error: "Couldn't read that folder." }))
    const listing: Listing = "entries" in result ? result.entries : { error: result.error }
    setListings((current) => ({ ...current, [dir]: listing }))
    if (dir === companyRoot && Array.isArray(listing) && listing[0]) {
      const first = listing[0]
      setRealRoot(first.path.slice(0, first.path.length - first.name.length - 1))
    }
  }, [companyRoot])

  useEffect(() => {
    last = { companyRoot, listings, open, realRoot }
  }, [companyRoot, listings, open, realRoot])

  // ponytail: polls every open folder on a timer; a file watcher would push changes instead, if this ever gets slow.
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "visible") for (const dir of [companyRoot, ...open]) void read(dir)
    }
    refresh()
    const timer = setInterval(refresh, FILES_REFRESH_MS)
    return () => clearInterval(timer)
  }, [companyRoot, open, read])

  const toggle = (dir: string) => setOpen((current) => (current.includes(dir) ? current.filter((d) => d !== dir) : [...current, dir]))
  const mention = (entry: FolderEntry) => emitMention(relativeTo(realRoot ?? companyRoot, entry.path))
  const openFile = (entry: FolderEntry) => {
    void openTab(companyRoot, entry.path, entry.name)
    // On a phone this list is the whole screen, so it closes to show the file that was picked.
    if (window.matchMedia("(max-width: 640px)").matches) router.replace(closeHref, { scroll: false })
  }

  const renderDir = (dir: string, depth: number) => {
    const listing = listings[dir]
    if (!listing) return <p className="files-panel-note" style={{ paddingLeft: depth * 14 }}>Reading…</p>
    if (!Array.isArray(listing)) return <p className="files-panel-note" style={{ paddingLeft: depth * 14 }}>{listing.error}</p>
    if (listing.length === 0) return <p className="files-panel-note" style={{ paddingLeft: depth * 14 }}>Empty</p>
    return (
      <ul className="files-panel-list" aria-label={depth === 0 ? `${companyName}'s files` : undefined}>
        {listing.map((entry) => {
          const expanded = entry.kind === "folder" && open.includes(entry.path)
          return (
            <li key={entry.path} className={entry.kind === "file" ? "files-panel-file" : undefined}>
              <button
                type="button"
                className="files-panel-row"
                style={{ paddingLeft: 6 + depth * 14 }}
                aria-expanded={entry.kind === "folder" ? expanded : undefined}
                onClick={() => (entry.kind === "folder" ? toggle(entry.path) : openFile(entry))}
                title={entry.kind === "file" ? "Open this file" : undefined}
              >
                {entry.kind === "folder" ? (expanded ? <ChevronDown aria-hidden /> : <ChevronRight aria-hidden />) : <span className="files-panel-gap" aria-hidden />}
                {entry.kind === "folder" ? <Folder aria-hidden /> : <File aria-hidden />}
                <span className="files-panel-name">{entry.name}</span>
              </button>
              {entry.kind === "file" ? (
                <button type="button" className="files-panel-at" aria-label={`Mention ${entry.name} in your message`} title="Mention this file in your message" onClick={() => mention(entry)}>
                  <AtSign aria-hidden />
                </button>
              ) : null}
              {expanded ? renderDir(entry.path, depth + 1) : null}
            </li>
          )
        })}
      </ul>
    )
  }

  return (
    <aside className="skills-panel files-panel" data-kept={kept ? "" : undefined} aria-labelledby="files-panel-title">
      <header className="skills-panel-top">
        <h2 id="files-panel-title" ref={headingRef} tabIndex={-1}>
          Files
        </h2>
        <Link href={closeHref} scroll={false} className="skills-panel-close" aria-label="Close files">
          <X className="size-4" aria-hidden /> Close
        </Link>
      </header>
      <p className="skills-panel-intro">{companyName}&apos;s folder, as it is right now. Click a file to open and edit it, or @ to mention it in your message.</p>
      {renderDir(companyRoot, 0)}
    </aside>
  )
}
