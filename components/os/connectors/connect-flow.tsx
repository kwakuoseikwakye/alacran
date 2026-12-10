"use client"

import React, { useState } from "react"
import { useRouter } from "next/navigation"

function useSafeState<T>(initial: T | (() => T)): [T, React.Dispatch<React.SetStateAction<T>>] {
  try {
    return useState<T>(initial)
  } catch {
    const val = typeof initial === "function" ? (initial as () => T)() : initial
    return [val, () => {}]
  }
}

/** The three places a row puts this flow's pieces: status under the name, action on the right edge, form below. */
export type FlowParts = { status: React.ReactNode; action: React.ReactNode; form: React.ReactNode }

export function ConnectFlow({
  slug,
  connected,
  keySaved,
  keys,
  guidance,
  row,
}: {
  slug: string
  connected: boolean
  keySaved: boolean
  keys: string[]
  guidance?: string
  /** Lays the pieces into the same two-line row every other tool uses. */
  row: (parts: FlowParts) => React.ReactNode
}) {
  const router = useRouter()
  const [open, setOpen] = useSafeState(false)
  const [values, setValues] = useSafeState<Record<string, string>>({})
  const [busy, setBusy] = useSafeState(false)
  const [error, setError] = useSafeState<string | null>(null)
  // A saved key shows Manage; Manage reveals Disconnect.
  const [managing, setManaging] = useSafeState(false)

  const save = async () => {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch("/api/connections/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slug, values }),
      })
      const body = (await res.json()) as { ok: boolean; error?: string }
      if (!body.ok) throw new Error(body.error ?? "save failed")
      setOpen(false)
      setValues({})
      router.refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : "save failed")
    } finally {
      setBusy(false)
    }
  }

  const disconnect = async () => {
    setBusy(true)
    setError(null)
    try {
      await fetch("/api/connections/connect", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slug }),
      })
      router.refresh()
    } finally {
      setBusy(false)
    }
  }

  const statusChip = <span>{connected ? "Connected" : keySaved ? "Key saved" : "Not connected"}</span>
  const BUTTON =
    "shrink-0 rounded-full border border-os-border px-3 py-1 text-xs text-os-text transition-colors hover:border-os-border-strong hover:bg-os-surface2 disabled:opacity-40"

  if (open) {
    return row({ status: statusChip, action: null, form: (
      <div className="mt-3">
        {keys.map((k) => (
          <input
            key={k}
            type="password"
            autoComplete="off"
            placeholder={k}
            value={values[k] ?? ""}
            onChange={(e) => setValues((v) => ({ ...v, [k]: e.target.value }))}
            className="mb-1.5 w-full rounded-md border border-os-border bg-os-surface2 px-2 py-1.5 font-mono text-[10.5px] text-os-text placeholder:text-os-dim focus:border-os-border-strong focus:outline-none"
          />
        ))}
        {error && <div className="mb-1.5 font-mono text-[9.5px] text-os-err">{error}</div>}
        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={() => {
              setOpen(false)
              setError(null)
            }}
            className="rounded-full px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.1em] text-os-dim transition-colors hover:text-os-text"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy || keys.some((k) => !(values[k] ?? "").trim())}
            onClick={() => void save()}
            className="rounded-full border border-os-border-strong px-3 py-1 font-mono text-[10px] uppercase tracking-[0.1em] text-os-text transition-colors hover:bg-os-text hover:text-os-bg disabled:opacity-40"
          >
            {busy ? "Saving…" : "Save & connect"}
          </button>
        </div>
      </div>
    ) })
  }

  const action =
    connected || keySaved ? (
      keySaved ? (
        managing ? (
          <button type="button" disabled={busy} onClick={() => void disconnect()} className={BUTTON}>
            Disconnect
          </button>
        ) : (
          <button type="button" onClick={() => setManaging(true)} className={BUTTON}>
            Manage
          </button>
        )
      ) : (
        <span
          title="Set up on this computer, outside Alacrán, so there is nothing to manage here"
          className="shrink-0 cursor-default px-3 py-1 text-xs text-os-muted"
        >
          Managed
        </span>
      )
    ) : keys.length > 0 ? (
      <button type="button" onClick={() => setOpen(true)} className={BUTTON}>
        Set up
      </button>
    ) : (
      <span
        title={guidance ?? "Connects through local setup, not a pasted key"}
        className="shrink-0 cursor-help rounded-full border border-os-border px-3 py-1 text-xs text-os-muted"
      >
        Setup
      </span>
    )

  return row({ status: statusChip, action, form: null })
}
