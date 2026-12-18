"use client"

import { createContext, useContext, useState, type ReactNode } from "react"
import { ATTACHED_LINE, companyPictureUrl, isCompanyPicture, type WebMedia } from "@/lib/chat/media"

/** The company the open chat belongs to; pictures from its folder need it. Outside a chat there is none. */
export const ChatCompanyContext = createContext<string | null>(null)

/** A picture from inside the company. Without a chat around it, or if it can't be read, it stays as its path. */
export function CompanyPicture({ path, alt, thumb }: { path: string; alt?: string; thumb?: boolean }) {
  const companyId = useContext(ChatCompanyContext)
  const [failed, setFailed] = useState(false)
  if (!companyId || failed || !isCompanyPicture(path)) return <code>{path}</code>
  return (
    // eslint-disable-next-line @next/next/no-img-element -- a file from the company, served by this app; next/image adds nothing here
    <img
      className={thumb ? "chat-picture chat-picture-thumb" : "chat-picture"}
      src={companyPictureUrl(companyId, path)}
      alt={alt || path}
      title={path}
      loading="lazy"
      onError={() => setFailed(true)}
    />
  )
}

/**
 * A picture or video from the web: a button naming the site until it is clicked, because loading it tells that
 * site the chat was opened. Once clicked it loads with no referrer.
 */
export function WebMediaView({ media, alt }: { media: WebMedia; alt?: string }) {
  const [shown, setShown] = useState(false)
  const [failed, setFailed] = useState(false)
  if (!shown) {
    const verb = media.kind === "picture" ? "Show picture" : "Play video"
    return (
      <button type="button" className="chat-media-ask" onClick={() => setShown(true)} title={media.url}>
        {verb} from {media.host}
      </button>
    )
  }
  if (failed) return <span className="chat-media-failed">Couldn&apos;t load it from {media.host}.</span>
  if (media.kind === "picture") {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- an address from an answer, loaded only after a click
      <img className="chat-picture" src={media.url} alt={alt || `Picture from ${media.host}`} referrerPolicy="no-referrer" onError={() => setFailed(true)} />
    )
  }
  if (media.kind === "video") {
    return <video className="chat-video" src={media.url} controls autoPlay preload="metadata" onError={() => setFailed(true)} />
  }
  return (
    <iframe
      className="chat-video"
      src={`${media.embed}?autoplay=1`}
      title={alt || `Video from ${media.host}`}
      allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
      allowFullScreen
      // YouTube refuses an embed that names no page ("Video player configuration error"); this names only the
      // app's own loopback address, never a path.
      referrerPolicy="strict-origin-when-cross-origin"
      // Its own origin only: it can run YouTube's player, never reach the app or open windows unasked.
      sandbox="allow-scripts allow-same-origin allow-presentation"
    />
  )
}

/** The person's own message: an "Attached:" picture shows as a picture; everything else stays their words. */
export function UserText({ text }: { text: string }) {
  const out: ReactNode[] = []
  let words: string[] = []
  const flush = () => {
    if (words.length) out.push(<p key={out.length}>{words.join("\n")}</p>)
    words = []
  }
  for (const line of text.split("\n")) {
    const attached = ATTACHED_LINE.exec(line)
    if (attached && isCompanyPicture(attached[1].trim())) {
      flush()
      out.push(<CompanyPicture key={out.length} path={attached[1].trim()} thumb />)
    } else words.push(line)
  }
  flush()
  return <>{out}</>
}
