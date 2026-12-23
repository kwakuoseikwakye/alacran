"use client"

import React, { useState } from "react"
import Link from "next/link"
import { connectComposioApp, refreshComposioAccounts } from "@/lib/composio/settings"
import type { SocialApp } from "@/lib/composio/social"
import { ToolRow, type RowUse } from "./connection-card"

export const SOCIAL_SENTENCE = "These connect through Composio. Your assistant can read from them; anything it would post waits for your OK."

const ROW_BUTTON =
  "shrink-0 rounded-full border border-os-border px-3 py-1 text-xs text-os-text transition-colors hover:border-os-border-strong hover:bg-os-surface2 cursor-pointer disabled:cursor-default disabled:opacity-60"

/** Under the group's heading: how these connect, and while Composio is off, the one step that comes first. */
export function SocialIntro({ enabled }: { enabled: boolean }) {
  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <p className="min-w-0 flex-1 basis-64 text-xs text-os-muted">{SOCIAL_SENTENCE}</p>
      {enabled ? null : (
        <Link href="/system/settings#tools" className={ROW_BUTTON}>
          Set up Composio
        </Link>
      )}
    </div>
  )
}

/** What to do when an app Composio can't sign in to by itself refuses: it is a step in Composio, not a fault here. */
const ownAppHelp = (name: string) =>
  `${name} needs your own developer app first. Create one with ${name === "X" ? "X" : "Meta"}, add it to your Composio account under Auth configs, then press Connect again.`

/** The Social media group's rows. Signing in happens in the browser, on Composio's page. */
export function SocialApps({
  apps,
  enabled,
  connected: initial,
  use,
}: {
  apps: readonly SocialApp[]
  /** Composio is on, with a key. */
  enabled: boolean
  /** The apps with an account, by Composio's name. */
  connected: readonly string[]
  use: (slug: string) => RowUse | undefined
}) {
  const [connected, setConnected] = useState<readonly string[]>(initial)
  const [busy, setBusy] = useState<string | null>(null)
  // The app whose sign-in page was opened, and what its row says about it.
  const [open, setOpen] = useState<string | null>(null)
  const [note, setNote] = useState<{ slug: string; text: string; failed: boolean } | null>(null)

  async function connect(app: SocialApp) {
    setBusy(app.slug)
    setNote(null)
    const r = await connectComposioApp(app.slug).catch(() => ({ ok: false as const, message: "Couldn't reach Composio." }))
    setBusy(null)
    if (r.ok && r.url.startsWith("https://")) {
      // The Mac shell sends a new window to the normal browser.
      window.open(r.url, "_blank", "noopener,noreferrer")
      setOpen(app.slug)
      setNote({ slug: app.slug, text: "Finish signing in in your browser, then press “I've signed in”.", failed: false })
    } else {
      setNote({ slug: app.slug, text: app.ownApp ? ownAppHelp(app.name) : r.ok ? "Couldn't open that sign-in page." : r.message, failed: true })
    }
  }

  async function check(app: SocialApp) {
    setBusy(app.slug)
    const r = await refreshComposioAccounts().catch(() => ({ ok: false as const, message: "Couldn't reach Composio." }))
    setBusy(null)
    if (!r.ok) return setNote({ slug: app.slug, text: r.message, failed: true })
    setConnected(Object.keys(r.accounts))
    if (r.accounts[app.slug]) {
      setOpen(null)
      setNote(null)
    } else {
      setNote({ slug: app.slug, text: `Composio doesn't show ${app.name} as connected yet. Finish signing in, then try again.`, failed: true })
    }
  }

  return apps.map((app) => {
    const on = enabled && connected.includes(app.slug)
    const working = busy === app.slug
    return (
      <ToolRow
        key={app.slug}
        slug={app.slug}
        name={app.name}
        description={app.about}
        status={<span>{on ? "Connected" : "Not connected"}</span>}
        use={on ? use(app.slug) : undefined}
        action={
          // Off: the group's heading carries the one button that leads anywhere.
          !enabled ? undefined : on ? (
            <Link href="/system/settings#tools" className={ROW_BUTTON} aria-label={`Manage ${app.name}`}>
              Manage
            </Link>
          ) : (
            <button type="button" className={ROW_BUTTON} disabled={busy !== null} aria-label={open === app.slug ? undefined : `Connect ${app.name}`} onClick={() => (open === app.slug ? check(app) : connect(app))}>
              {working ? (open === app.slug ? "Checking…" : "Opening…") : open === app.slug ? "I've signed in" : "Connect"}
            </button>
          )
        }
      >
        {note?.slug === app.slug ? (
          <p role="status" className={`mt-2 pl-10 text-xs ${note.failed ? "text-destructive" : "text-os-text"}`}>
            {note.text}
          </p>
        ) : null}
      </ToolRow>
    )
  })
}
