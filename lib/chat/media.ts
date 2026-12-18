/**
 * What a picture or video in a chat message is (owner, 2026-12-18). Client-safe: the markdown renderer reads it.
 *
 * Web media is only ever named here; nothing loads until the person clicks, because showing it would tell that
 * site the chat was opened (README: nothing leaves the machine unless you ask).
 */
export type WebMedia =
  | { kind: "picture"; url: string; host: string }
  | { kind: "video"; url: string; host: string }
  | { kind: "youtube"; url: string; host: string; embed: string }

const PICTURE = /\.(png|jpe?g|gif|webp|avif)$/i
const VIDEO = /\.(mp4|webm|mov|m4v)$/i
const YOUTUBE_ID = /^[\w-]{11}$/

export function webMedia(raw: string): WebMedia | null {
  let u: URL
  try {
    u = new URL(raw)
  } catch {
    return null
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null
  const host = u.hostname.replace(/^www\./, "")
  const id =
    host === "youtu.be"
      ? u.pathname.slice(1)
      : host === "youtube.com" || host === "m.youtube.com"
        ? u.pathname === "/watch"
          ? u.searchParams.get("v") ?? ""
          : (/^\/(?:shorts|embed|live)\/([^/]+)/.exec(u.pathname)?.[1] ?? "")
        : null
  if (id !== null) {
    // The no-cookie player: YouTube still sees the play, but sets no tracking cookie until then.
    return YOUTUBE_ID.test(id) ? { kind: "youtube", url: u.href, host, embed: `https://www.youtube-nocookie.com/embed/${id}` } : null
  }
  if (PICTURE.test(u.pathname)) return { kind: "picture", url: u.href, host }
  if (VIDEO.test(u.pathname)) return { kind: "video", url: u.href, host }
  return null
}

/** A picture named by its place in the company (`state/uploads/a.png`), never a web address or an absolute path. */
export function isCompanyPicture(p: string): boolean {
  return /\.(png|jpe?g|gif|webp)$/i.test(p) && !/^[a-z][\w+.-]*:/i.test(p) && !p.startsWith("/") && !p.split(/[\\/]/).includes("..")
}

/** The "Attached:" line the paperclip writes (attach-button.tsx), when it names a picture. */
export const ATTACHED_LINE = /^Attached: (.+)$/
export const attachesPicture = (text: string) =>
  text.split("\n").some((line) => isCompanyPicture(ATTACHED_LINE.exec(line)?.[1].trim() ?? ""))

export const companyPictureUrl = (companyId: string, p: string) =>
  `/api/chat/${encodeURIComponent(companyId)}/picture?path=${encodeURIComponent(p)}`
