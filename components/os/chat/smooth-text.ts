import { useEffect, useState } from "react"
import { prefersReducedMotion } from "@/components/os/motion"

/** One step of the reveal; ~33 steps a second. */
export const TICK_MS = 30

const WORD = /\s*\S+/y

/**
 * How much of `text` to show after `shown` characters: the next whole word, and more at once the further
 * behind the reveal is, so a fast stream never leaves the words trailing far behind what has arrived.
 */
export function nextReveal(text: string, shown: number): number {
  const behind = text.length - shown
  if (behind <= 0) return text.length
  let words = 1 + Math.floor(behind / 160)
  let n = Math.max(0, shown)
  while (words-- > 0 && n < text.length) {
    WORD.lastIndex = n
    n = WORD.exec(text) ? WORD.lastIndex : text.length
  }
  return n
}

/**
 * A streaming answer, revealed word by word instead of in the chunks it arrives in. Whatever is already there
 * when it mounts shows at once (reopening a chat mid-answer doesn't replay it); only what arrives after moves.
 */
export function useSmoothText(text: string): string {
  const [shown, setShown] = useState(() => text.length)
  useEffect(() => {
    if (shown === text.length) return
    if (shown > text.length || prefersReducedMotion()) {
      setShown(text.length)
      return
    }
    const id = setTimeout(() => setShown((s) => nextReveal(text, Math.min(s, text.length))), TICK_MS)
    return () => clearTimeout(id)
  }, [text, shown])
  return text.slice(0, Math.min(shown, text.length))
}
