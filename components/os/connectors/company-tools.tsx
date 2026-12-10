"use client"

import { useState } from "react"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import { saveMcpServers } from "@/lib/save-mcp-servers"
import { addServer, removeServer } from "@/lib/tools/company-tool-list"
import type { McpServer } from "@/lib/mcp-validation"
import type { ConnectedTool } from "@/lib/tools/connected"

export type Offer = { name: string; label: string; url: string }

export type CompanyServers = ReturnType<typeof useCompanyServers>

/**
 * The open company's tool addresses, shared by "Add by address" at the top of
 * Connected tools and the rows under Connected. Saves go through
 * `saveMcpServers` and roll back on a refusal. Only useState, so it runs in the
 * board's interaction harness.
 */
export function useCompanyServers(agentId: string | null, initial: ConnectedTool[]) {
  const [servers, setServers] = useState<McpServer[]>(
    initial.filter((t) => t.kind === "mcp" && t.url).map((t) => ({ name: t.name, url: t.url! }))
  )
  const [message, setMessage] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const [pending, setPending] = useState(false)

  async function commit(next: McpServer[]) {
    if (!agentId) return false
    const previous = servers
    setServers(next)
    setPending(true)
    const r = await saveMcpServers(agentId, next)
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
      return false
    }
    return commit(r.servers)
  }

  const remove = (name: string) => commit(removeServer(servers, name))

  return { agentId, servers, message, failed, pending, add, remove }
}

function SignInNote() {
  return (
    <p className="text-os-muted text-xs">
      Each new tool needs a one-time sign-in: run <code>claude</code> in this company and type <code>/mcp</code>.{" "}
      <Link href="/terminal" className="underline underline-offset-4">
        Open the terminal
      </Link>
    </p>
  )
}

/** The preset quick-adds, a Name + address form and the sign-in note. */
export function AddByAddress({ company, companyName, offers }: { company: CompanyServers; companyName: string | null; offers: Offer[] }) {
  const [name, setName] = useState("")
  const [url, setUrl] = useState("")

  if (!company.agentId) {
    return <p className="text-os-muted text-xs">Tools are available for companies set up in Alacrán.</p>
  }

  const available = offers.filter((o) => !company.servers.some((s) => s.name === o.name))

  async function add(candidate: McpServer) {
    if (await company.add(candidate)) {
      setName("")
      setUrl("")
    }
  }

  return (
    <div className="space-y-3 text-sm">
      <p className="text-os-muted text-xs">
        Add a tool to {companyName ?? "this company"} by its address. Choose which tools its assistant may use in Company profile &rsaquo; Tools.
      </p>
      {available.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {available.map((o) => (
            <Button key={o.name} size="sm" variant="outline" disabled={company.pending} onClick={() => void add({ name: o.name, url: o.url })}>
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
        <Button size="sm" type="submit" disabled={company.pending}>
          Add
        </Button>
      </form>
      <SignInNote />
    </div>
  )
}

/** Manage opens the address, Remove and the sign-in note, inline. */
export function CompanyServerRow({ server, company }: { server: McpServer; company: CompanyServers }) {
  return (
    <div className="space-y-2 pt-2 text-sm">
      <code className="text-os-muted block truncate text-xs">{server.url}</code>
      <Button size="sm" variant="outline" disabled={company.pending} onClick={() => void company.remove(server.name)}>
        Remove
      </Button>
      <SignInNote />
    </div>
  )
}
