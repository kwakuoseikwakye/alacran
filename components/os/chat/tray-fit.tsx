"use client"
import { useEffect, useRef } from "react"

/**
 * Sets `--tray-top` on the open "Waiting for your OK" tray to where its one line
 * ends, so its body can stop 16px above the window's bottom (globals.css). The
 * line's position moves with whatever sits above it (the first-run card, the AI
 * setup card), so no fixed offset fits every page.
 *
 * And `--tray-room`, the space down to the message box, so the open tray stops
 * above it and the box stays in view; it scrolls itself past that. Left unset
 * when that space is under MIN_ROOM (a short window), where a sliver of tray
 * would be worse than covering the box until the tray is closed.
 */
const MIN_ROOM = 200
/** The tray body's height that keeps the message box in view (12px clear of it), or null for the window-based cap. */
export const trayRoom = (lineBottom: number, boxTop: number | null): number | null => {
  const room = boxTop === null ? 0 : boxTop - lineBottom - 12
  return room >= MIN_ROOM ? room : null
}
export function TrayFit() {
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const tray = ref.current?.closest("details")
    const line = tray?.querySelector(":scope > summary")
    if (!tray || !line) return
    // ponytail: measured on open and on resize only; a card above (or the message box) changing height while the
    // tray is open leaves the old figure until the next toggle. Add a ResizeObserver on the column if that bites.
    const box = tray.closest("main")?.querySelector("form.composer")
    const fit = () => {
      const top = Math.ceil(line.getBoundingClientRect().bottom)
      tray.style.setProperty("--tray-top", `${top}px`)
      const room = trayRoom(top, box ? Math.floor(box.getBoundingClientRect().top) : null)
      if (room !== null) tray.style.setProperty("--tray-room", `${room}px`)
      else tray.style.removeProperty("--tray-room")
    }
    fit()
    // Open, the tray lies over the conversation; a click anywhere else or Escape folds it, so it never stands
    // between the person and the chat (owner, 2026-12-14). A click inside it (a card's buttons) leaves it open.
    const foldOnOutside = (e: PointerEvent) => {
      // A card's confirm dialog renders outside the tray (a portal): a click there is still inside the tray's work.
      if (!tray.open || !(e.target instanceof Element) || tray.contains(e.target) || e.target.closest("[role=alertdialog], [role=dialog]")) return
      tray.open = false
    }
    const foldOnEscape = (e: KeyboardEvent) => {
      // An open dialog (a card's confirm) handles its own Escape.
      if (e.key === "Escape" && tray.open && !document.querySelector("[role=alertdialog], [role=dialog]")) tray.open = false
    }
    tray.addEventListener("toggle", fit)
    window.addEventListener("resize", fit)
    document.addEventListener("pointerdown", foldOnOutside)
    document.addEventListener("keydown", foldOnEscape)
    return () => {
      tray.removeEventListener("toggle", fit)
      window.removeEventListener("resize", fit)
      document.removeEventListener("pointerdown", foldOnOutside)
      document.removeEventListener("keydown", foldOnEscape)
    }
  }, [])
  return <span ref={ref} hidden />
}
