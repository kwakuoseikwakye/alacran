"use client"

import { useEffect, useRef, useState, useSyncExternalStore } from "react"
import { createPortal } from "react-dom"
import { AtSign, File, MessageSquare, X } from "lucide-react"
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
import { TOOLBAR_TABS_ID } from "@/components/os/topbar"
import { emitMention, FILES_REFRESH_MS } from "./files-panel"
import { closeTab, editTab, isDirty, loadTab, openFilesOf, refreshTab, saveTab, showTab, subscribeOpenFiles, type OpenFile } from "./open-files"

/** What the bar says beside the path. Nothing for a file that was only opened. */
export function statusOf(file: OpenFile): string {
  if (file.saving) return "Saving…"
  if (isDirty(file)) return "Unsaved changes"
  return file.justSaved ? "Saved" : ""
}

const never = () => () => {}

/**
 * Tabs for the chat (owner, 2026-12-23): the chat first, then one tab per file opened from the Files panel. They sit in
 * the toolbar, in line with Back and Forward ("that's where it must open"), through the toolbar's slot; the editor of
 * the tab being shown fills the page. The chat stays mounted under it (hidden in CSS), so an answer being written keeps
 * streaming. Nothing shows until a file is opened. Saving goes through `saveTextFile`, which commits that one file.
 */
export function FileTabs({ companyRoot, chatId, chatName }: { companyRoot: string; chatId: string; chatName: string }) {
  // Nothing fills the store on the server, so the same read serves both and a first paint never disagrees.
  const read = () => openFilesOf(companyRoot)
  const state = useSyncExternalStore(subscribeOpenFiles, read, read)
  const [closing, setClosing] = useState<OpenFile | null>(null)
  // The toolbar's slot. With none (a page with no toolbar, a test) the strip stays in the page, above the editor.
  const slot = useSyncExternalStore(never, () => document.getElementById(TOOLBAR_TABS_ID), () => null)
  const active = state.files.find((f) => f.path === state.active) ?? null
  const activePath = active?.status === "ready" ? active.path : null

  // With more tabs than fit, the strip scrolls sideways: the tab being shown is brought into view.
  const strip = useRef<HTMLDivElement>(null)
  // A block body on purpose: newer browsers return a promise from scrollIntoView, and an effect that returns anything
  // but a clean-up function takes the page down ("destroy is not a function", found in the browser, 2026-12-23).
  useEffect(() => {
    strip.current?.querySelector("[data-current]")?.scrollIntoView({ block: "nearest", inline: "nearest" })
  }, [state.active, state.files.length])

  // Picking another chat in the sidebar shows that chat, with the files still open as tabs beside it.
  useEffect(() => {
    showTab(companyRoot, null)
  }, [companyRoot, chatId])

  // The file being looked at is read again every few seconds, so what the assistant writes shows as it is written.
  useEffect(() => {
    if (!activePath) return
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void refreshTab(companyRoot, activePath)
    }, FILES_REFRESH_MS)
    return () => clearInterval(timer)
  }, [companyRoot, activePath])

  if (state.files.length === 0) return null
  const tabs = (
    <div ref={strip} className="file-tabs" role="group" aria-label="Chat and open files">
      <div className="file-tab-wrap" data-current={active ? undefined : ""}>
        <button type="button" className="file-tab" aria-current={active ? undefined : "page"} onClick={() => showTab(companyRoot, null)}>
          <MessageSquare aria-hidden />
          <span className="file-tab-name">{chatName}</span>
        </button>
      </div>
      {state.files.map((file) => {
        const current = file.path === state.active
        return (
          <div key={file.path} className="file-tab-wrap" data-current={current ? "" : undefined}>
            <button type="button" className="file-tab" aria-current={current ? "page" : undefined} title={file.rel} onClick={() => showTab(companyRoot, file.path)}>
              <File aria-hidden />
              <span className="file-tab-name">{file.name}</span>
              {isDirty(file) ? <span className="file-tab-dot" role="img" aria-label="unsaved changes" /> : null}
            </button>
            <button
              type="button"
              className="file-tab-close"
              aria-label={`Close ${file.name}`}
              onClick={() => (isDirty(file) ? setClosing(file) : closeTab(companyRoot, file.path))}
            >
              <X aria-hidden />
            </button>
          </div>
        )
      })}
    </div>
  )
  return (
    <>
      {slot ? createPortal(tabs, slot) : tabs}
      {active ? <FileEditor key={active.path} root={companyRoot} file={active} /> : null}
      <AlertDialog open={closing !== null} onOpenChange={(open) => (open ? undefined : setClosing(null))}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Close {closing?.name} without saving?</AlertDialogTitle>
            <AlertDialogDescription>What you changed in this file hasn&apos;t been saved, and closing it throws that away.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep editing</AlertDialogCancel>
            <AlertDialogAction onClick={() => (closing ? closeTab(companyRoot, closing.path) : undefined)}>Close without saving</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

function FileEditor({ root, file }: { root: string; file: OpenFile }) {
  const save = () => void saveTab(root, file.path)
  return (
    <section className="file-editor" aria-label={`${file.name}, a file in this company`}>
      <header className="file-editor-bar">
        <p className="file-editor-path" title={file.rel}>
          {file.rel}
        </p>
        <p className="file-editor-status" role="status">
          {statusOf(file)}
        </p>
        {file.status === "ready" ? (
          <button
            type="button"
            className="file-editor-btn"
            title="Put this file in your message, so the assistant reads it"
            onClick={() => {
              emitMention(file.rel)
              showTab(root, null)
            }}
          >
            <AtSign aria-hidden /> Mention in chat
          </button>
        ) : null}
        {file.status === "ready" && !file.readOnly ? (
          <button type="button" className="file-editor-btn file-editor-save" disabled={!isDirty(file) || file.saving} onClick={save}>
            Save
          </button>
        ) : null}
      </header>
      {file.readOnly ? <p className="file-editor-note">{file.readOnly}</p> : null}
      {file.problem ? (
        <p className="file-editor-note" role="alert">
          <span>{file.problem}</span>
          {file.stale ? (
            <button type="button" className="file-editor-btn" onClick={() => void loadTab(root, file.path)}>
              Throw away my changes and load the new version
            </button>
          ) : null}
        </p>
      ) : null}
      {file.status === "loading" ? (
        <p className="file-editor-note">Opening…</p>
      ) : file.status === "ready" ? (
        <textarea
          className="file-editor-text"
          aria-label={`Contents of ${file.rel}`}
          value={file.text}
          readOnly={Boolean(file.readOnly)}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          onChange={(event) => editTab(root, file.path, event.target.value)}
          onKeyDown={(event) => {
            if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
              event.preventDefault()
              save()
            }
          }}
        />
      ) : null}
    </section>
  )
}
