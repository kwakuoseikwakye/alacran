"use client"

import { useCallback, useContext, useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { CopyPlus } from "lucide-react"
import { useAdvancedMode } from "@/components/advanced-only"
import { DiffView } from "@/components/diff-view"
import { Tip } from "@/components/os/tip"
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
import { discardOwnCopy, keepOwnCopy, ownCopyDiff, ownCopyView, startOwnCopy } from "@/lib/chat/own-copy-actions"
import type { OwnCopyDiff, OwnCopyView } from "@/lib/chat/own-copy-impl"
import { AiMenuContext } from "./agent-picker"
import { afterSetup } from "./chat-setup"

const FAILED = "That didn't go through. Try again in a moment."
const files = (n: number) => `${n} file${n === 1 ? "" : "s"}`

/**
 * The header's "Give this chat its own copy": advanced only. A chat that already has one shows its bar instead; the
 * dialog stays through that change, since a page refresh can land while it is saying what isn't in the copy.
 */
export function OwnCopyButton({ companyId, companyName, chatId, has }: { companyId: string; companyName: string; chatId: string; has: boolean }) {
  const advanced = useAdvancedMode()
  const menu = useContext(AiMenuContext)
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  /** The copy is made, and something isn't in it: said before going on. */
  const [made, setMade] = useState<{ chatId: string; note: string } | null>(null)
  if (!advanced || (has && !made)) return null
  const go = (id: string) => {
    setOpen(false)
    setMade(null)
    afterSetup(companyId, chatId, id, () => router.refresh())
  }
  async function start() {
    setBusy(true)
    setError("")
    const res = await startOwnCopy(companyId, chatId === "new" ? (menu?.newChatId() ?? crypto.randomUUID()) : chatId).catch(() => ({ ok: false as const, message: FAILED }))
    setBusy(false)
    if (!res.ok) setError(res.message)
    else if (res.note) setMade({ chatId: res.chatId, note: res.note })
    else go(res.chatId)
  }
  return (
    <>
      {has ? null : (
        <Tip text="Give this chat its own copy of the files" side="bottom">
          <button type="button" className="chat-menu-trigger" aria-label="Give this chat its own copy of the files" onClick={() => setOpen(true)}>
            <CopyPlus aria-hidden />
          </button>
        </Tip>
      )}
      <AlertDialog open={open} onOpenChange={(next) => (made && !next ? go(made.chatId) : setOpen(next))}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{made ? "This chat has its own copy" : "Give this chat its own copy of the files?"}</AlertDialogTitle>
            <AlertDialogDescription>
              {made
                ? made.note
                : `It works on a separate copy, so it can't get in the way of your other chats. You see what it changed and choose what to do with it: ${companyName} stays as it is until you press Keep.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <AlertDialogFooter className="pb-0.5">
            {made ? null : <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>}
            <AlertDialogAction
              disabled={busy}
              onClick={(e) => {
                // It stays open until the copy is made, or says why it wasn't.
                e.preventDefault()
                if (made) go(made.chatId)
                else void start()
              }}
            >
              {made ? "OK" : busy ? "Copying…" : "Make a copy"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

export type OwnCopyBarViewProps = {
  companyName: string
  /** Null while it is being read. */
  view: OwnCopyView | null
  diffs: Record<string, OwnCopyDiff | null>
  notice: string
  busy: boolean
  onOpen: (file: string) => void
  onKeep: () => void
  onDiscard: () => void
}

/** Pure: what this chat changed in its copy, and what to do with it. */
export function OwnCopyBarView({ companyName, view, diffs, notice, busy, onOpen, onKeep, onDiscard }: OwnCopyBarViewProps) {
  const changed = view?.ok ? view.files : []
  return (
    <section className="own-copy" aria-label="This chat's own copy of the files">
      <div className="own-copy-line">
        <p>
          <strong>This chat has its own copy of the files.</strong>{" "}
          {!view ? "" : !view.ok ? view.message : changed.length === 0 ? "Nothing changed in it yet." : `${files(changed.length)} changed. ${companyName} stays as it is until you press Keep.`}
        </p>
        <div className="save-card-actions">
          {!view ? null : changed.length > 0 ? (
            <>
              <button type="button" className="save-card-keep" disabled={busy} onClick={onKeep}>Keep</button>
              <button type="button" disabled={busy} onClick={onDiscard}>Discard…</button>
            </>
          ) : (
            <button type="button" disabled={busy} onClick={onDiscard}>Stop using a copy</button>
          )}
        </div>
      </div>
      {changed.length > 0 ? (
        <details className="own-copy-files">
          <summary>See what changed</summary>
          <div className="team-card-diff">
            {changed.map((f) => (
              <details key={f.path} onToggle={(e) => e.currentTarget.open && onOpen(f.path)}>
                <summary>{`${f.status === "A" ? "New: " : f.status === "D" ? "Deleted: " : ""}${f.path}`}</summary>
                {!(f.path in diffs) ? <p>Loading…</p> : !diffs[f.path] ? <p>Couldn&apos;t load this file&apos;s changes.</p> : diffs[f.path]!.notice ? <p>{diffs[f.path]!.notice}</p> : <DiffView oldText={diffs[f.path]!.before} newText={diffs[f.path]!.after} />}
              </details>
            ))}
          </div>
          {view?.ok && view.ignored.length > 0 ? <p>It also made files this company never saves ({view.ignored.join(", ")}). Keep leaves them behind, and Discard deletes them.</p> : null}
        </details>
      ) : null}
      {notice ? <p role="status">{notice}</p> : null}
    </section>
  )
}

/**
 * The bar at the top of a chat that has a copy. It shows in both modes: a copy is state the person has to be able to
 * leave, not a feature to discover. `stamp` changes when an answer ends, so what changed is read again.
 */
export function OwnCopyBar({ companyId, companyName, chatId, has, stamp }: { companyId: string; companyName: string; chatId: string; has: boolean; stamp: string }) {
  const router = useRouter()
  const [view, setView] = useState<OwnCopyView | null>(null)
  const [diffs, setDiffs] = useState<Record<string, OwnCopyDiff | null>>({})
  const [notice, setNotice] = useState("")
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const read = useCallback(async () => {
    const next = await ownCopyView(companyId, chatId).catch(() => ({ ok: false as const, message: FAILED }))
    setView(next)
    setDiffs({})
  }, [companyId, chatId])
  useEffect(() => {
    if (has) void read()
  }, [has, read, stamp])
  // What Keep or Discard said belongs to that copy, not to the next one.
  useEffect(() => {
    if (!has) return
    setNotice("")
    setView(null)
  }, [has])

  if (!has) return notice ? <p className="home-chat-notice" role="status">{notice}</p> : null
  const seen = view?.ok ? view.files.map((f) => f.path) : []
  async function act(what: typeof keepOwnCopy) {
    setBusy(true)
    const res = await what(companyId, chatId, seen).catch(() => ({ ok: false, message: FAILED }))
    setNotice(res.message)
    if (res.ok) router.refresh()
    else await read()
    setBusy(false)
  }
  return (
    <>
      <OwnCopyBarView
        companyName={companyName}
        view={view}
        diffs={diffs}
        notice={notice}
        busy={busy}
        onOpen={(file) => void ownCopyDiff(companyId, chatId, file).catch(() => null).then((d) => setDiffs((now) => ({ ...now, [file]: d })))}
        onKeep={() => void act(keepOwnCopy)}
        onDiscard={() => (seen.length > 0 ? setConfirming(true) : void act(discardOwnCopy))}
      />
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Discard what this chat changed?</AlertDialogTitle>
            <AlertDialogDescription>
              {`This deletes the chat's copy and its changes to ${files(seen.length)} (${seen.slice(0, 5).join(", ")}${seen.length > 5 ? ` and ${seen.length - 5} more` : ""}). It can't be undone. ${companyName}'s own files and this conversation stay.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="pb-0.5">
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => void act(discardOwnCopy)}>Discard changes</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
