/**
 * Documents into what Alacrán knows: one note per file through the same
 * `/api/brain/dump` route (and checks) the Brain page's box uses, the file's
 * name (without its extension) as the title so retrieval reads human.
 * Shared by that box and the chat's paperclip. Client-safe: no Node imports.
 */

/** Documents we can honestly ingest: anything that reads as text. */
export const TEXTY = /\.(md|markdown|txt|csv|json|ya?ml|html?|log)$/i
/** Embedding a monster helps nobody. */
export const MAX_DOC_BYTES = 1_000_000

export type IngestResult = { ok: true; saved: number; skipped: number; embedded: number } | { ok: false; message: string }

type Post = (url: string, init: RequestInit) => Promise<Pick<Response, "ok" | "json">>

export async function ingestDocs(
  files: File[],
  opts: { companyId?: string; folder?: string; tags?: string[] },
  post: Post = fetch
): Promise<IngestResult> {
  const texty = files.filter((f) => TEXTY.test(f.name) || f.type.startsWith("text/"))
  const skipped = files.length - texty.length
  if (texty.length === 0) return { ok: false, message: "only text documents for now (.md .txt .csv .json …)" }
  let saved = 0
  let embedded = 0
  try {
    for (const f of texty) {
      if (f.size > MAX_DOC_BYTES) throw new Error(`${f.name} is over 1MB`)
      const content = await f.text()
      if (!content.trim()) continue
      const res = await post("/api/brain/dump", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: content,
          title: f.name.replace(/\.[^.]+$/, ""),
          folder: opts.folder,
          tags: opts.tags,
          companyId: opts.companyId,
        }),
      })
      const body = await res.json()
      if (!res.ok) throw new Error(body.error?.toString() ?? `saving ${f.name} failed`)
      saved += 1
      if (body.embedded) embedded += 1
    }
    return { ok: true, saved, skipped, embedded }
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : "ingest failed" }
  }
}
