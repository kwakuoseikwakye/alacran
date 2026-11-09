/** What gets read aloud at most; the rest is on screen. */
export const SPEAKABLE_MAX = 4000
export const SPEAKABLE_MORE = "…and more on screen."

/**
 * A reply as something a voice can say (Ruling 6): code blocks become "(code)",
 * links their label, bare URLs "(link)", markdown marks go, and it is capped at SPEAKABLE_MAX with
 * a closing line saying the rest is on screen. Pure.
 */
export function speakableText(markdown: string): string {
  const text = markdown
    .replace(/```[\s\S]*?(?:```|$)/g, " (code) ")
    .replace(/`[^`\n]+`/g, "(code)")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/<https?:[^>\s]+>/g, "(link)")
    .replace(/\bhttps?:\/\/[^\s)\]>]*[^\s)\]>.,;:!?'"]/g, "(link)")
    .replace(/^[ \t]{0,3}#{1,6}[ \t]+/gm, "")
    .replace(/^[ \t]{0,3}>[ \t]?/gm, "")
    .replace(/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+/gm, "")
    .replace(/^[ \t]*(?:[-*_][ \t]*){3,}$/gm, "")
    .replace(/(\*\*|__|~~)(.+?)\1/g, "$2")
    .replace(/(^|[^\w*])[*_]([^*_\n]+)[*_](?![\w*])/g, "$1$2")
    .replace(/\|/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
  if (text.length <= SPEAKABLE_MAX) return text
  const room = SPEAKABLE_MAX - SPEAKABLE_MORE.length - 1
  const cut = text.slice(0, room)
  const space = cut.lastIndexOf(" ")
  return `${(space > room / 2 ? cut.slice(0, space) : cut).trimEnd()} ${SPEAKABLE_MORE}`
}
