import { mkdir, realpath, writeFile } from "node:fs/promises"
import path from "node:path"
import { getEffectiveAgents } from "@/lib/get-effective-agents"
import { HIDDEN } from "@/lib/hidden-text"
import { ATTACHABLE } from "./attach-names"

/**
 * A file attached in the chat is kept inside the company, where the agent may open it with its file tools
 * (Claude Code reads pictures and PDFs), and under `state/`, which the starter template keeps out of git.
 */
export const ATTACH_DIR = "state/uploads"
/** The middleware buffers about 10 MB of a request, and base64 adds a third. */
export const MAX_ATTACH_BYTES = 5_000_000

type Saved = { ok: true; path: string } | { ok: false; message: string }

/** The name it is saved under: a browser's file name never holds a separator, so one that does is refused. */
export function attachName(name: string): Saved {
  if (/[/\\\0]/.test(name)) return { ok: false, message: "That file name can't be used" }
  const clean = name
    .normalize("NFC")
    .replace(new RegExp(HIDDEN.source, "gu"), "")
    .replace(/[^\p{L}\p{N} ._()-]/gu, "-")
    .replace(/^[\s.-]+/, "")
    .slice(-100)
  if (!ATTACHABLE.test(clean)) return { ok: false, message: "Only pictures (PNG, JPG, GIF, WebP), PDFs and text files can be attached" }
  return { ok: true, path: clean }
}

export async function saveAttachment(root: string, name: string, bytes: Uint8Array): Promise<Saved> {
  const named = attachName(name)
  if (!named.ok) return named
  if (bytes.length === 0) return { ok: false, message: "That file is empty" }
  if (bytes.length > MAX_ATTACH_BYTES) return { ok: false, message: "That file is over 5 MB" }
  const realRoot = await realpath(root)
  const inside = (p: string) => p === realRoot || p.startsWith(realRoot + path.sep)
  const dir = path.join(realRoot, ATTACH_DIR)
  const outside = { ok: false as const, message: "Couldn't save it inside the company's folder" }
  // A link in the way would take the write out of the company: check what exists before writing anything.
  for (const p of [path.join(realRoot, "state"), dir]) {
    const real = await realpath(p).catch(() => null)
    if (real && !inside(real)) return outside
  }
  await mkdir(dir, { recursive: true })
  if (!inside(await realpath(dir))) return outside
  const { name: stem, ext } = path.parse(named.path)
  for (let n = 1; n <= 99; n++) {
    const file = n === 1 ? named.path : `${stem}-${n}${ext}`
    try {
      // wx: never replaces a file, and never follows a link left at that name.
      await writeFile(path.join(dir, file), bytes, { flag: "wx" })
      return { ok: true, path: `${ATTACH_DIR}/${file}` }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err
    }
  }
  return { ok: false, message: "There are too many files with that name" }
}

/** POST /api/chat/<company>/attach `{ name, data }` (data in base64): saves it and answers with the path. */
export async function handleAttach(
  request: Request,
  companyId: string,
  agents: () => Promise<Array<{ id: string; rootPath: string }>> = getEffectiveAgents
): Promise<Response> {
  const body = (await request.json().catch(() => null)) as { name?: unknown; data?: unknown } | null
  if (typeof body?.name !== "string" || typeof body.data !== "string" || !body.data) {
    return Response.json({ ok: false, message: "That file didn't arrive. Try again." }, { status: 400 })
  }
  if (body.data.length > Math.ceil(MAX_ATTACH_BYTES / 3) * 4) return Response.json({ ok: false, message: "That file is over 5 MB" }, { status: 413 })
  const agent = (await agents()).find((a) => a.id === companyId)
  if (!agent) return Response.json({ ok: false, message: "That company isn't here any more." }, { status: 404 })
  const saved = await saveAttachment(agent.rootPath, body.name, Buffer.from(body.data, "base64"))
  return Response.json(saved, { status: saved.ok ? 200 : 400 })
}
