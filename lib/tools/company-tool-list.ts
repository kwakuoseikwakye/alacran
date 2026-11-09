import { isSafeServerName, isSafeServerUrl, type McpServer } from "@/lib/mcp-servers-config"

export type ListEdit = { ok: true; servers: McpServer[] } | { ok: false; message: string }

/** Pure: validate a candidate tool and return the new list. Plain-English refusals. */
export function addServer(list: McpServer[], candidate: McpServer): ListEdit {
  const name = candidate.name.trim()
  const url = candidate.url.trim()
  if (!isSafeServerName(name)) return { ok: false, message: "Give the tool a short name using letters, numbers, - or _." }
  if (!isSafeServerUrl(url)) return { ok: false, message: "The address must start with https://." }
  if (list.some((s) => s.name.toLowerCase() === name.toLowerCase())) {
    return { ok: false, message: `${name} is already added.` }
  }
  return { ok: true, servers: [...list, { name, url }] }
}

export function removeServer(list: McpServer[], name: string): McpServer[] {
  return list.filter((s) => s.name !== name)
}
