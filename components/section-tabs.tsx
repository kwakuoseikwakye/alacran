"use client"

import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react"
import { scrollToHash } from "@/lib/scroll-to-hash"

/** `group` is an optional heading shown above the first tab of each run of the same group. */
export type SectionTab = { id: string; label: string; icon?: ReactNode; group?: string }

/** A plain left click, the only one the tabs take over: ⌘, Ctrl, Shift, Alt or a middle click still opens the link. */
export const plainClick = (e: { button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }) =>
  e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey

/** Scroll-aware in-page navigation. Hash links still work without JS; the
 * active treatment follows the section the user is actually reading. */
export function SectionTabs({
  items,
  className,
}: {
  items: SectionTab[]
  className: string
}) {
  const [active, setActive] = useState(items[0]?.id ?? "")
  // While a click's own scroll runs, the sections it passes must not take the highlight (it flickered through
  // each, and a last section too short to reach the top handed it to the one above).
  const scrolling = useRef(false)
  function hold() {
    scrolling.current = true
    const done = () => {
      scrolling.current = false
      clearTimeout(timer)
      document.removeEventListener("scrollend", done, true)
    }
    // scrollend never fires when there was nothing to scroll, hence the timer.
    const timer = setTimeout(done, 1200)
    document.addEventListener("scrollend", done, true)
  }

  useEffect(() => {
    const fromHash = window.location.hash.slice(1)
    if (items.some((item) => item.id === fromHash)) setActive(fromHash)

    const elements = items
      .map((item) => document.getElementById(item.id))
      .filter((element): element is HTMLElement => Boolean(element))
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0]
        if (visible?.target.id && !scrolling.current) setActive(visible.target.id)
      },
      { rootMargin: "-18% 0px -68% 0px", threshold: 0 }
    )
    elements.forEach((element) => observer.observe(element))
    // Back and Forward between tabs: the page scrolls itself (the hash), the highlight follows the hash.
    const onHash = () => {
      const id = window.location.hash.slice(1)
      if (!items.some((item) => item.id === id)) return
      setActive(id)
      hold()
    }
    window.addEventListener("hashchange", onHash)
    return () => {
      observer.disconnect()
      window.removeEventListener("hashchange", onHash)
    }
  }, [items])

  // The browser's own anchor jump landed before the smooth scroll could start, so a click jumped. Scroll here
  // instead; pushState keeps the hash and the back button, and a modified click still opens the link as usual.
  function go(event: MouseEvent<HTMLAnchorElement>, id: string) {
    if (!document.getElementById(id) || !plainClick(event)) return
    event.preventDefault()
    setActive(id)
    if (window.location.hash !== `#${id}`) window.history.pushState(null, "", `#${id}`)
    hold()
    scrollToHash(window, document)
  }

  return (
    <nav className={className} aria-label="Page sections">
      <ul>
        {items.map((item, i) => (
          <li key={item.id}>
            {item.group && item.group !== items[i - 1]?.group && (
              <span className="section-tabs-group">{item.group}</span>
            )}
            <a
              href={`#${item.id}`}
              aria-current={active === item.id ? "location" : undefined}
              className={active === item.id ? "active" : ""}
              onClick={(event) => go(event, item.id)}
            >
              {item.icon}{item.label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  )
}
