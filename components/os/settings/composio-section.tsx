"use client"

import { useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { Row } from "@/components/settings-sections"
import {
  chooseComposioAccount,
  connectComposioApp,
  disconnectComposioAccount,
  labelComposioAccount,
  refreshComposioAccounts,
  removeComposioKey,
  saveComposioKey,
  searchComposioApps,
  setComposioEnabled,
} from "@/lib/composio/settings"
// Types only: these modules import node:fs and must never reach the client bundle.
import type { ComposioAccount, ComposioSettingsView } from "@/lib/composio/settings-impl"
import type { Toolkit } from "@/lib/composio/client"

export const COMPOSIO_STATEMENT =
  "With Composio on, these apps' data and sign-ins go through Composio's service under your own Composio account."

export const CONNECT_HINT = "Connecting an app sets it up in your Composio account."

type Result = { ok: true } | { ok: false; message: string }

/**
 * Preferences › Connected tools › Use Composio (your own key). Off by default; nothing is asked of
 * Composio until a key is saved AND the switch is on. The key field is write-only.
 */
export function ComposioSection({ initial }: { initial: ComposioSettingsView }) {
  const [enabled, setEnabled] = useState(initial.enabled)
  const [hasKey, setHasKey] = useState(initial.hasKey)
  const [keyDraft, setKeyDraft] = useState("")
  const [accounts, setAccounts] = useState(initial.accounts)
  const [chosen, setChosen] = useState(initial.chosen)
  const [status, setStatus] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function run(act: () => Promise<Result>): Promise<boolean> {
    setBusy(true)
    setStatus(null)
    const r = await act().catch(() => ({ ok: false as const, message: "Couldn't do that. Try again." }))
    setBusy(false)
    if (!r.ok) setStatus(r.message)
    return r.ok
  }

  async function refresh() {
    const r = await refreshComposioAccounts().catch(() => null)
    if (r?.ok) setAccounts(r.accounts)
    else if (r) setStatus(r.message)
  }

  return (
    <div className="space-y-2.5">
      <Row title="Use Composio (your own key)" description={COMPOSIO_STATEMENT}>
        <Switch
          checked={enabled}
          disabled={busy || !hasKey}
          aria-label="Use Composio"
          onCheckedChange={async (on) => {
            if (await run(() => setComposioEnabled(on))) setEnabled(on)
          }}
        />
      </Row>

      <div className="native-setting-row">
        <div className="min-w-0 flex-1 space-y-2">
          <p className="text-sm font-semibold">Composio key</p>
          {hasKey ? (
            <div className="flex items-center gap-2">
              <p className="text-xs text-muted-foreground">Key saved.</p>
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={async () => {
                  if (await run(() => removeComposioKey())) {
                    setHasKey(false)
                    setEnabled(false)
                    setAccounts({})
                    setChosen({})
                  }
                }}
              >
                Remove
              </Button>
            </div>
          ) : (
            <form
              className="flex flex-wrap items-center gap-2"
              onSubmit={async (e) => {
                e.preventDefault()
                if (await run(() => saveComposioKey(keyDraft))) {
                  setHasKey(true)
                  setKeyDraft("")
                }
              }}
            >
              <input
                type="password"
                autoComplete="off"
                spellCheck={false}
                value={keyDraft}
                onChange={(e) => setKeyDraft(e.target.value)}
                placeholder="Paste your key from composio.dev"
                aria-label="Composio key"
                className="min-w-0 flex-1 rounded-md border px-2 py-1 text-sm"
              />
              <Button type="submit" size="sm" disabled={busy || !keyDraft.trim()}>
                Save key
              </Button>
            </form>
          )}
        </div>
      </div>

      {status && (
        <p className="text-xs text-muted-foreground" role="status">
          {status}
        </p>
      )}

      {enabled && hasKey && (
        <ComposioApps accounts={accounts} chosen={chosen} setChosen={setChosen} refresh={refresh} run={run} busy={busy} />
      )}
    </div>
  )
}

function openOutside(url: string) {
  // Only an https link is ever opened; the server already refused anything else.
  if (!url.startsWith("https://")) return
  // The Mac shell sends a new window to the normal browser (setWindowOpenHandler → openExternal).
  window.open(url, "_blank", "noopener,noreferrer")
}

function ComposioApps({
  accounts,
  chosen,
  setChosen,
  refresh,
  run,
  busy,
}: {
  accounts: Record<string, ComposioAccount[]>
  chosen: Record<string, string>
  setChosen: (c: Record<string, string>) => void
  refresh: () => Promise<void>
  run: (act: () => Promise<Result>) => Promise<boolean>
  busy: boolean
}) {
  const [search, setSearch] = useState("")
  const [toolkits, setToolkits] = useState<Toolkit[] | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const loaded = useRef(false)

  async function find(q: string) {
    const r = await searchComposioApps(q).catch(() => null)
    if (r?.ok) {
      setToolkits(r.toolkits)
      setMessage(null)
    } else setMessage(r?.message ?? "Couldn't reach Composio.")
  }

  // One look on open (guarded: Strict Mode mounts twice and each look is a call to Composio).
  useEffect(() => {
    if (loaded.current) return
    loaded.current = true
    void refresh()
    void find("")
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const connected = Object.entries(accounts).filter(([, list]) => list.length > 0)

  return (
    <div className="space-y-3">
      <div className="space-y-2">
        <p className="text-sm font-semibold">Your connected apps</p>
        {connected.length === 0 && <p className="text-xs text-muted-foreground">None yet. Connect one below.</p>}
        {connected.map(([slug, list]) => (
          <div key={slug} className="native-setting-row">
            <div className="min-w-0 flex-1 space-y-2">
              <p className="text-sm font-semibold">{slug}</p>
              {list.map((a) => (
                <div key={a.id} className="flex flex-wrap items-center gap-2">
                  {list.length > 1 && (
                    <input
                      type="radio"
                      name={`composio-${slug}`}
                      aria-label="Use this account"
                      checked={chosen[slug] === a.id}
                      disabled={busy}
                      onChange={async () => {
                        if (await run(() => chooseComposioAccount(slug, a.id))) setChosen({ ...chosen, [slug]: a.id })
                      }}
                    />
                  )}
                  <input
                    defaultValue={a.label}
                    placeholder="Name this account (only on this computer)"
                    aria-label="Account name"
                    maxLength={64}
                    className="min-w-0 flex-1 rounded-md border px-2 py-1 text-xs"
                    onBlur={(e) => {
                      if (e.target.value !== a.label) void run(() => labelComposioAccount(slug, a.id, e.target.value))
                    }}
                  />
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    onClick={async () => {
                      if (await run(() => disconnectComposioAccount(slug, a.id))) await refresh()
                    }}
                  >
                    Disconnect
                  </Button>
                </div>
              ))}
              {list.length > 1 && !chosen[slug] && (
                <p className="text-xs text-muted-foreground">Choose which account your assistant uses for this app.</p>
              )}
            </div>
          </div>
        ))}
        <Button variant="outline" size="sm" disabled={busy} onClick={() => void refresh()}>
          I&apos;ve finished signing in
        </Button>
      </div>

      <div className="space-y-2">
        <p className="text-sm font-semibold">Add an app</p>
        <p className="text-xs text-muted-foreground">{CONNECT_HINT}</p>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            void find(search)
          }}
        >
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search apps"
            aria-label="Search apps"
            className="min-w-0 flex-1 rounded-md border px-2 py-1 text-sm"
          />
          <Button type="submit" size="sm" variant="outline">
            Search
          </Button>
        </form>
        {message && <p className="text-xs text-muted-foreground">{message}</p>}
        {toolkits === null && !message && <p className="text-xs text-muted-foreground">Looking…</p>}
        {toolkits?.length === 0 && <p className="text-xs text-muted-foreground">No apps match that.</p>}
        <ul className="space-y-2">
          {toolkits?.map((t) => (
            <li key={t.slug} className="native-setting-row">
              <div className="flex min-w-0 items-center gap-2">
                {t.logo?.startsWith("https://") && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={t.logo} alt="" width={20} height={20} className="shrink-0 rounded-sm" referrerPolicy="no-referrer" />
                )}
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold">{t.name}</p>
                  {t.description && <p className="line-clamp-2 text-xs text-muted-foreground">{t.description}</p>}
                </div>
              </div>
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={async () => {
                  const r = await connectComposioApp(t.slug).catch(() => null)
                  if (r?.ok) {
                    openOutside(r.url)
                    setMessage("Finish signing in in your browser, then press “I've finished signing in”.")
                  } else setMessage(r?.message ?? "Couldn't reach Composio.")
                }}
              >
                Connect
              </Button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}
