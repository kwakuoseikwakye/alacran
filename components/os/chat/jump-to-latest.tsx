"use client"

import { useEffect, useState, type MouseEvent, type RefObject } from "react"
import { ArrowDown } from "lucide-react"
import { Tip } from "@/components/os/tip"
import { prefersReducedMotion } from "@/components/os/motion"

type Scroller = Pick<HTMLElement, "scrollHeight" | "scrollTop" | "clientHeight">

/** Close enough to the end to count as there. */
export const atBottom = (el: Scroller): boolean => el.scrollHeight - el.scrollTop - el.clientHeight < 48

const sizeOf = (el: HTMLElement) => `${el.clientWidth}x${el.clientHeight}`
const sizes = new WeakMap<HTMLElement, string>()
/** Where the chat stood when last looked at. */
const tops = new WeakMap<HTMLElement, number>()
/** Called once the chat has been put right at its present size. */
export function settled(el: HTMLElement): void {
  sizes.set(el, sizeOf(el))
  tops.set(el, el.scrollTop)
}
/**
 * Whether the chat has changed size since then. The browser scrolls by itself when it does, to keep the reader's place
 * (a drawer opening beside the chat rewraps every line), and that scroll says nothing about what the person wants: taken
 * for theirs, it left a chat that was at its end somewhere above it.
 */
export const resizing = (el: HTMLElement): boolean => sizes.has(el) && sizes.get(el) !== sizeOf(el)

/** Puts the chat at its end. */
export const toEnd = (el: HTMLElement): void => void (el.scrollTop = el.scrollHeight)

/**
 * After a scroll, whether the chat goes on following its end (`was`: whether it did). Only moving up from the end stops
 * it. How far away the end is says nothing by itself: the chat hears about its own scroll a frame late, and by then a
 * step or a card may have been added below, which is not the person leaving.
 */
export function follows(el: HTMLElement, was: boolean): boolean {
  const up = el.scrollTop < (tops.get(el) ?? 0)
  tops.set(el, el.scrollTop)
  if (up && el.scrollHeight - el.scrollTop - el.clientHeight > 1) return false
  return was || atBottom(el)
}

/** Calls back whenever the chat, or anything in it, changes size: words, steps, a card, a picture that has loaded. */
export function onGrowth(el: HTMLElement, changed: () => void): () => void {
  if (typeof ResizeObserver === "undefined") return () => {}
  const sized = new ResizeObserver(changed)
  const watch = () => [el, ...el.children].forEach((part) => sized.observe(part))
  watch()
  // The greeting gives way to the messages when the first one is sent.
  const parts = new MutationObserver(watch)
  parts.observe(el, { childList: true })
  return () => {
    sized.disconnect()
    parts.disconnect()
  }
}

/** The message each chat began with when its earlier ones were asked for. */
const firsts = new WeakMap<HTMLElement, Element>()
export function markFirst(el: HTMLElement): void {
  const first = el.querySelector(".home-chat-turns > li")
  if (first) firsts.set(el, first)
}
/**
 * Once the earlier messages are in, goes to where they meet the rest: the last of them above, the message that used to
 * be first halfway down. Left where it was, a chat at its end would show nothing new. False until they are in.
 */
export function showEarlier(el: HTMLElement): boolean {
  const first = firsts.get(el)
  if (!first?.previousElementSibling) return false
  firsts.delete(el)
  el.scrollTop += first.getBoundingClientRect().top - el.getBoundingClientRect().top - el.clientHeight / 2
  return true
}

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
    if (!el) return
    const look = () => setAway(!atBottom(el))
    const moved = () => {
      if (!resizing(el)) look()
    }
    el.addEventListener("scroll", moved, { passive: true })
    // Where things stand once the chat has been laid out, and whenever it grows: a frame later, when a chat that was at
    // its end has been put back there (CompanyChat).
    const stop = onGrowth(el, () => requestAnimationFrame(look))
    return () => {
      el.removeEventListener("scroll", moved)
      stop()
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
