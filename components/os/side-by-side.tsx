"use client"

import { useEffect, useRef, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { Maximize2, X } from "lucide-react"
import { FileTabs } from "@/components/os/chat/file-tabs"
import { onMention } from "@/components/os/chat/files-panel"
import { ChatSignalMark } from "@/components/os/chat-marks"
import { Tip } from "@/components/os/tip"
import { panelQuery } from "@/lib/os/company-panel"
import { addPane, layoutKey, MAX_PANES, MENTION_MESSAGE, paneChatFrom, startLayout, type Pane } from "@/lib/os/side-by-side"

const FULL = "Four chats fit side by side. Close one to open another."

/**
 * The company's chats side by side: each pane is that chat's own page in a frame (lib/os/side-by-side.ts). Files and
 * Skills open beside all of them (the page renders those), and a file opened from there is a tab in the toolbar.
 */
export function SideBySide({
  companyId,
  companyRoot,
  chats,
}: {
  companyId: string
  companyRoot: string
  chats: Array<{ chatId: string; title: string }>
}) {
  const router = useRouter()
  const search = useSearchParams()
  const wanted = search.get("add")
  const [panes, setPanes] = useState<Pane[] | null>(null)
  const [notice, setNotice] = useState("")
  const frames = useRef(new Map<string, HTMLIFrameElement>())
  // The pane used last, by key: where a file mentioned from the shared Files panel goes.
  const [last, setLast] = useState<string | null>(null)
  const company = `/c/${encodeURIComponent(companyId)}`

  const open = (chatId: string, now: Pane[]) => {
    const next = addPane(now, chatId)
    setNotice(next.full ? FULL : "")
    setPanes(next.panes)
  }

  // Storage is this window's, so what is open is only known here. A chat's "Open side by side" arrives as ?add=.
  useEffect(() => {
    let now = panes
    if (!now) {
      let saved: string | null = null
      try {
        saved = localStorage.getItem(layoutKey(companyId))
      } catch {
        // Storage can be off: it simply starts fresh.
      }
      now = startLayout(saved, chats.find((c) => c.chatId !== wanted)?.chatId ?? null, () => crypto.randomUUID()).map((id) => ({ key: id, chatId: id }))
      // Nothing was open: the chat asked for takes the new chat's place.
      if (wanted && !saved) now = now.slice(0, -1)
    }
    if (wanted) {
      open(wanted, now)
      window.history.replaceState(null, "", `${company}/side-by-side${panelQuery(search)}`)
    } else if (now !== panes) setPanes(now)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once on opening, and again for each ?add=.
  }, [wanted])

  useEffect(() => {
    if (!panes) return
    try {
      localStorage.setItem(layoutKey(companyId), JSON.stringify(panes.map((p) => p.chatId)))
    } catch {
      // As above: it just won't be remembered.
    }
  }, [companyId, panes])

  // A pane says which chat it is showing, since deleting or clearing its chat moves it on to a new one.
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const chatId = paneChatFrom(event, window.location.origin)
      if (chatId) setPanes((now) => now?.map((p) => (frames.current.get(p.key)?.contentWindow === event.source ? { ...p, chatId } : p)) ?? null)
    }
    window.addEventListener("message", onMessage)
    return () => window.removeEventListener("message", onMessage)
  }, [])

  const title = (chatId: string) => chats.find((c) => c.chatId === chatId)?.title ?? "New chat"
  const shown = panes ?? []
  const full = shown.length >= MAX_PANES
  const current = shown.find((p) => p.key === last) ?? shown[0]

  useEffect(() =>
    onMention((rel) => {
      const pane = current ? frames.current.get(current.key)?.contentWindow : null
      if (!pane) return setNotice("Add a chat first, then mention the file in it.")
      pane.postMessage({ type: MENTION_MESSAGE, rel }, window.location.origin)
      setNotice(`Added to your message in “${title(current.chatId)}”.`)
    })
  )

  return (
    <main className="side-by-side" aria-labelledby="side-by-side-title">
      <FileTabs companyRoot={companyRoot} chatId="side-by-side" chatName="Side by side" />
      <header className="side-by-side-top">
        <h1 id="side-by-side-title">Side by side</h1>
        <select
          aria-label="Add a chat"
          value=""
          disabled={!panes || full}
          onChange={(e) => open(e.target.value === "new" ? crypto.randomUUID() : e.target.value, shown)}
        >
          <option value="" disabled>
            {full ? "Four chats fit" : "Add a chat…"}
          </option>
          <option value="new">New chat</option>
          {chats
            .filter((c) => !shown.some((p) => p.chatId === c.chatId))
            .map((c) => (
              <option key={c.chatId} value={c.chatId}>
                {c.title}
              </option>
            ))}
        </select>
        <p role="status">{notice}</p>
      </header>
      {panes?.length === 0 ? <p className="side-by-side-empty">No chats open here. Add one above.</p> : null}
      <div className="side-by-side-grid" data-count={shown.length}>
        {shown.map((p) => (
          <section key={p.key} className="side-by-side-pane" data-current={p === current && shown.length > 1 ? "" : undefined} aria-label={title(p.chatId)}>
            <div className="side-by-side-bar">
              <span className="side-by-side-name">{title(p.chatId)}</span>
              <ChatSignalMark companyId={companyId} chatId={p.chatId} />
              <Tip text="Open this chat on its own" side="bottom">
                <button type="button" aria-label={`Open ${title(p.chatId)} on its own`} onClick={() => router.push(`${company}/chat/${p.chatId}`)}>
                  <Maximize2 aria-hidden />
                </button>
              </Tip>
              <Tip text="Close this pane. The chat stays, and an answer goes on" side="bottom">
                <button
                  type="button"
                  aria-label={`Close the ${title(p.chatId)} pane`}
                  onClick={() => {
                    setNotice("")
                    setPanes(shown.filter((x) => x !== p))
                  }}
                >
                  <X aria-hidden />
                </button>
              </Tip>
            </div>
            <iframe
              ref={(el) => void (el ? frames.current.set(p.key, el) : frames.current.delete(p.key))}
              title={title(p.chatId)}
              src={`${company}/chat/${p.key.slice(0, 36)}`}
              // This page hears nothing when a frame takes the focus, so the frame's own window is asked, on every load.
              onLoad={(e) => e.currentTarget.contentWindow?.addEventListener("focus", () => setLast(p.key))}
            />
          </section>
        ))}
      </div>
    </main>
  )
}
