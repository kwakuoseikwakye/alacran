import { refuseNonLoopbackHost } from "@/lib/http/local-request"
import { checkScriptKey } from "@/lib/scripting/access"
import { runScriptCall, SCRIPT_BODY_MAX } from "@/lib/scripting/script-impl"

export const dynamic = "force-dynamic"

const refuse = (status: number, message: string) => Response.json({ ok: false, message }, { status })

/**
 * The `alacran-chat` command's door, shut unless the person turned "Scripts can open chats" on. Called by a program,
 * not a browser: Host pinned to loopback plus the key are its gate, the key is checked before the body is read, and a
 * request a web page made (it carries an Origin or Sec-Fetch-Site) is refused whatever it holds. Never logs the
 * request or the key. POST only (Next answers 405 to anything else).
 */
export async function POST(request: Request): Promise<Response> {
  const refusal = refuseNonLoopbackHost(request)
  if (refusal) return refusal
  if (request.headers.has("origin") || request.headers.has("sec-fetch-site")) return refuse(403, "Forbidden")
  if (!(await checkScriptKey(request.headers.get("authorization")))) return refuse(401, "Unauthorized")
  const length = Number(request.headers.get("content-length") ?? "0")
  if (!Number.isFinite(length) || length > SCRIPT_BODY_MAX) return refuse(413, "That's too long to send.")
  const text = await request.text().catch(() => "")
  if (Buffer.byteLength(text) > SCRIPT_BODY_MAX) return refuse(413, "That's too long to send.")
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    return refuse(400, "That couldn't be read, so nothing was sent.")
  }
  const res = await runScriptCall(body)
  return Response.json(res.body, { status: res.status, headers: { "Cache-Control": "no-store" } })
}
