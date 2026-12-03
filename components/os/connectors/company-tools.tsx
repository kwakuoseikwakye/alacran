"use client"

import { useState } from "react"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import { saveMcpServers } from "@/lib/save-mcp-servers"
import { addServer, removeServer } from "@/lib/tools/company-tool-list"
import type { McpServer } from "@/lib/mcp-validation"
import type { ConnectedTool } from "@/lib/tools/connected"

type Offer = { name: string; label: string; url: string }

export function CompanyTools({
  agentId,
  companyName,
  initial,
  offers,
}: {
  agentId: string | null
  companyName: string | null
  initial: ConnectedTool[]
  /** Presets and machine-pool entries, already de-duplicated by the page. */
  offers: Offer[]
}) {
  const [servers, setServers] = useState<McpServer[]>(
    initial.filter((t) => t.kind === "mcp" && t.url).map((t) => ({ name: t.name, url: t.url! }))
  )
  const [name, setName] = useState("")
  const [url, setUrl] = useState("")
  const [message, setMessage] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const [pending, setPending] = useState(false)

  if (!agentId) {
    return (
      <section className="rounded-xl border border-os-border p-4 text-sm">
        <h2 className="font-semibold">This company&apos;s tools</h2>
        <p className="text-os-muted mt-1">Tools are available for companies set up in Alacrán.</p>
      </section>
    )
  }

  async function commit(next: McpServer[]) {
    const previous = servers
    setServers(next)
    setPending(true)
    const r = await saveMcpServers(agentId!, next)
    setPending(false)
    setMessage(r.message)
    setFailed(!r.ok)
    if (!r.ok) setServers(previous)
    return r.ok
  }

  async function add(candidate: McpServer) {
    const r = addServer(servers, candidate)
    if (!r.ok) {
      setMessage(r.message)
      setFailed(true)
      return
    }
    if (await commit(r.servers)) {
      setName("")
      setUrl("")
    }
  }

  const available = offers.filter((o) => !servers.some((s) => s.name === o.name))
  const labelOf = (n: string) => offers.find((o) => o.name === n)?.label ?? n

  return (
    <section className="space-y-3 rounded-xl border border-os-border p-4 text-sm">
      <div>
        <h2 className="font-semibold">{companyName}&apos;s tools</h2>
        <p className="text-os-muted text-xs">
          Apps this company can reach. Choose which of them its assistant may use in Company profile &rsaquo; Tools.
        </p>
      </div>
      {servers.length === 0 ? (
        <p className="text-os-muted text-xs">No tools yet. Add one below.</p>
      ) : (
        <ul className="space-y-1">
          {servers.map((s) => (
            <li key={s.name} className="flex min-w-0 items-center gap-2">
              <span className="w-28 shrink-0 truncate font-medium">{labelOf(s.name)}</span>
              <code className="text-os-muted min-w-0 flex-1 truncate text-xs">{s.url}</code>
              <Button size="sm" variant="outline" disabled={pending} onClick={() => void commit(removeServer(servers, s.name))}>
                Remove
              </Button>
            </li>
          ))}
        </ul>
      )}
      <div className="space-y-2">
        <h3 className="font-medium">Add a tool</h3>
        {available.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {available.map((o) => (
              <Button key={o.name} size="sm" variant="outline" disabled={pending} onClick={() => void add({ name: o.name, url: o.url })}>
                + {o.label}
              </Button>
            ))}
          </div>
        )}
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            void add({ name, url })
          }}
        >
          <input aria-label="Tool name" placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} className="w-32 rounded-md border border-os-border bg-transparent px-2 py-1 text-xs" />
          <input aria-label="Tool address" placeholder="https://…" value={url} onChange={(e) => setUrl(e.target.value)} className="min-w-0 flex-1 rounded-md border border-os-border bg-transparent px-2 py-1 text-xs" />
          <Button size="sm" type="submit" disabled={pending}>
            Add
          </Button>
        </form>
      </div>
      {message && <p className={failed ? "text-destructive text-xs" : "text-os-muted text-xs"}>{message}</p>}
      <p className="text-os-muted text-xs">
        Each new tool needs a one-time sign-in: run <code>claude</code> in this company and type <code>/mcp</code>.{" "}
        <Link href="/terminal" className="underline underline-offset-4">
          Open the terminal
        </Link>
      </p>
    </section>
  )
}
