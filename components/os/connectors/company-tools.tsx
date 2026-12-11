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
