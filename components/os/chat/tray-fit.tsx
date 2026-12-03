"use client"
import { useEffect, useRef } from "react"

/**
 * Sets `--tray-top` on the open "Waiting for your OK" tray to where its one line
 * ends, so its body can stop 16px above the window's bottom (globals.css). The
 * line's position moves with whatever sits above it (the first-run card, the AI
 * setup card), so no fixed offset fits every page.
 */
export function TrayFit() {
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const tray = ref.current?.closest("details")
    const line = tray?.querySelector(":scope > summary")
    if (!tray || !line) return
    // ponytail: measured on open and on resize only; a card above changing height while the tray is open
    // leaves the old figure until the next toggle. Add a ResizeObserver on the column if that bites.
    const fit = () => tray.style.setProperty("--tray-top", `${Math.ceil(line.getBoundingClientRect().bottom)}px`)
    fit()
    tray.addEventListener("toggle", fit)
    window.addEventListener("resize", fit)
    return () => {
      tray.removeEventListener("toggle", fit)
      window.removeEventListener("resize", fit)
    }
  }, [])
  return <span ref={ref} hidden />
}
