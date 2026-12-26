"use client"

import { useEffect, useState, type MouseEvent, type RefObject } from "react"
import { ArrowDown } from "lucide-react"
import { Tip } from "@/components/os/tip"
import { prefersReducedMotion } from "@/components/os/motion"

type Scroller = Pick<HTMLElement, "scrollHeight" | "scrollTop" | "clientHeight">

/** Close enough to the end that a new line should be followed. The chat's own scroll-stick asks this too. */
export const atBottom = (el: Scroller): boolean => el.scrollHeight - el.scrollTop - el.clientHeight < 48

const sizeOf = (el: HTMLElement) => `${el.clientWidth}x${el.clientHeight}`
const sizes = new WeakMap<HTMLElement, string>()
/** Called once the chat has been put right at its present size. */
export const settled = (el: HTMLElement): void => void sizes.set(el, sizeOf(el))
/**
 * Whether the chat has changed size since then. The browser scrolls by itself when it does, to keep the reader's place
 * (a drawer opening beside the chat rewraps every line), and that scroll says nothing about what the person wants: taken
 * for theirs, it left a chat that was at its end somewhere above it.
 */
export const resizing = (el: HTMLElement): boolean => sizes.has(el) && sizes.get(el) !== sizeOf(el)

/**
 * To the end of the conversation, quickly however long it is: straight to the last screen or so, then a glide. No glide
 * while an answer is being written, since the end would move on during it, nor under reduced motion.
 */
export function jump(el: HTMLElement, writing: boolean): void {
  const glide = !writing && !prefersReducedMotion()
  if (glide) el.scrollTop = Math.max(el.scrollTop, el.scrollHeight - 2.5 * el.clientHeight)
  el.scrollTo({ top: el.scrollHeight, behavior: glide ? "smooth" : "instant" })
}

/** The round arrow over the end of the conversation: there only while the person has scrolled up from it. */
export function JumpToLatest({ log, writing }: { log: RefObject<HTMLElement | null>; writing: boolean }) {
  const [away, setAway] = useState(false)
  useEffect(() => {
    const el = log.current
    if (!el || typeof ResizeObserver === "undefined") return
    const look = () => setAway(!atBottom(el))
    const moved = () => {
      if (!resizing(el)) look()
    }
    el.addEventListener("scroll", moved, { passive: true })
    // Where things stand once the chat has been laid out, and after a new size: a frame later, when a chat that was at
    // its end has been put back there (CompanyChat).
    const sized = new ResizeObserver(() => requestAnimationFrame(look))
    sized.observe(el)
    return () => {
      el.removeEventListener("scroll", moved)
      sized.disconnect()
    }
  }, [log])
  if (!away) return null
  const go = (event: MouseEvent<HTMLButtonElement>) => {
    if (!log.current) return
    jump(log.current, writing)
    // Pressed from the keyboard: the button is about to go, so focus moves on to the message box, not nowhere.
    if (event.detail === 0) log.current.closest(".home-chat")?.querySelector("textarea")?.focus()
  }
  return (
    <div className="chat-jump">
      <Tip text="Go to the latest message">
        <button type="button" aria-label="Go to the latest message" onClick={go}>
          <ArrowDown aria-hidden />
        </button>
      </Tip>
    </div>
  )
}
