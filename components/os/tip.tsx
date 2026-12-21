"use client"

import type { ReactNode } from "react"
import { Tooltip } from "radix-ui"

/**
 * What an icon does, on hover and on keyboard focus, for a control with no words of its own (owner, 2026-12-21).
 * The control keeps its aria-label as its name; this is the line about what it does, and it replaces a `title`,
 * which the browser shows only after a second and never on focus. The child must take a ref: a button, a link, or
 * a Radix trigger with `asChild`. Its own provider, so any component can use it and a test can render it bare.
 */
export function Tip({ text, side = "top", children }: { text: string; side?: "top" | "right" | "bottom" | "left"; children: ReactNode }) {
  return (
    <Tooltip.Provider delayDuration={350}>
      <Tooltip.Root>
        <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
        <Tooltip.Portal>
          <Tooltip.Content className="app-tip" side={side} sideOffset={6} collisionPadding={8}>
            {text}
          </Tooltip.Content>
        </Tooltip.Portal>
      </Tooltip.Root>
    </Tooltip.Provider>
  )
}
