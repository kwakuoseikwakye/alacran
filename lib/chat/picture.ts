import { readFile, realpath, stat } from "node:fs/promises"
import path from "node:path"
import { getEffectiveAgents } from "@/lib/get-effective-agents"

/**
 * A picture from inside a company, for the chat to show (owner, 2026-12-18): an attachment, or one an answer
 * names by its path. Pictures only, and never SVG, which is a document that can run script on this origin.
 */
const TYPES: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp" }
export const MAX_PICTURE_BYTES = 20_000_000

type Read = { ok: true; bytes: Buffer; type: string } | { ok: false; status: number }

/**
 * `rel` is relative to the company and is never trusted: no absolute path, no `..`, no hidden segment (`.git`,
 * `.env`, an agent's own folder), nothing under `secrets/`, and the real path must still be inside the company
 * once links are followed.
 */
export async function readCompanyPicture(root: string, rel: string): Promise<Read> {
  const no = { ok: false as const, status: 404 }
  const type = TYPES[path.extname(rel).toLowerCase()]
  if (!type || !rel || rel.includes("\0") || path.isAbsolute(rel) || /^[a-z]:/i.test(rel)) return no
  const parts = rel.split(/[\\/]+/)
  if (parts.some((p) => p === ".." || p.startsWith(".")) || parts[0] === "secrets") return no
  try {
    const realRoot = await realpath(root)
    const real = await realpath(path.join(realRoot, rel))
    if (!real.startsWith(realRoot + path.sep)) return no
    const info = await stat(real)
    if (!info.isFile()) return no
    if (info.size > MAX_PICTURE_BYTES) return { ok: false, status: 413 }
    return { ok: true, bytes: await readFile(real), type }
  } catch {
    return no
  }
}

/**
 * GET /api/chat/<company>/picture?path=<relative path>. Another site cannot use it even from a page the person
 * has open: a browser that says where the request came from must say this app, and the answer may only be
 * embedded by this app (Cross-Origin-Resource-Policy).
 */
export async function handlePicture(
  request: Request,
  companyId: string,
  agents: () => Promise<Array<{ id: string; rootPath: string }>> = getEffectiveAgents
): Promise<Response> {
  const site = request.headers.get("sec-fetch-site")
  if (site && site !== "same-origin" && site !== "none") return new Response(null, { status: 403 })
  const rel = new URL(request.url).searchParams.get("path") ?? ""
  const agent = (await agents()).find((a) => a.id === companyId)
  if (!agent) return new Response(null, { status: 404 })
  const read = await readCompanyPicture(agent.rootPath, rel)
  if (!read.ok) return new Response(null, { status: read.status })
  return new Response(new Uint8Array(read.bytes), {
    headers: {
      "Content-Type": read.type,
      "X-Content-Type-Options": "nosniff",
      "Cross-Origin-Resource-Policy": "same-origin",
      "Cache-Control": "no-cache",
    },
  })
}
