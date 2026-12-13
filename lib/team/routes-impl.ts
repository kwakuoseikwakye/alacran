import { COMPANY_ID } from "@/lib/chat/conversation"
import { TURN_ID } from "@/lib/chat/thread"
import { refuseNonLocal } from "@/lib/http/local-request"
import { addRounds, approveRun, cancelRun, createRun, readRun, runDiff, settleRunGate, startRun, stopRun, undoRun, type RunnerDeps } from "./runner"

const json = (status: number, body: object) => Response.json(body, { status })
const bad = (message: string) => json(400, { ok: false, message })
const FAILED = "That didn't go through, so nothing changed. Try again."

async function readBody(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const body = await request.json()
    return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : null
  } catch {
    return null
  }
}

const answer = (r: { ok: boolean; status?: number; message?: string }) =>
  r.ok ? json(200, r) : json(r.status ?? 400, { ok: false, message: r.message })

/** POST /api/team/<companyId>: start a run from a chat. Never throws. */
export async function handleCreate(request: Request, companyId: string, deps: RunnerDeps = {}): Promise<Response> {
  try {
    const refusal = refuseNonLocal(request)
    if (refusal) return refusal
    if (!COMPANY_ID.test(companyId)) return bad("That company isn't one this app keeps.")
    const body = await readBody(request)
    if (!body || typeof body.chatId !== "string" || !TURN_ID.test(body.chatId) || typeof body.request !== "string") return bad("That request couldn't be read, so nothing started.")
    return answer(await createRun({ companyId, chatId: body.chatId, request: body.request }, deps))
  } catch {
    return json(500, { ok: false, message: FAILED })
  }
}

/** GET /api/team/<companyId>/<runId>[?diff=1]. Never throws. */
export async function handleRead(request: Request, companyId: string, runId: string, deps: RunnerDeps = {}): Promise<Response> {
  try {
    const refusal = refuseNonLocal(request)
    if (refusal) return refusal
    if (!COMPANY_ID.test(companyId) || !TURN_ID.test(runId)) return bad("That isn't a run this app keeps.")
    if (new URL(request.url).searchParams.get("diff") === "1") {
      const diff = await runDiff(companyId, runId, deps)
      return diff ? json(200, { ok: true, diff }) : json(404, { ok: false, message: "That run isn't here." })
    }
    const run = await readRun(companyId, runId, deps)
    return run ? json(200, { ok: true, run }) : json(404, { ok: false, message: "That run isn't here." })
  } catch {
    return json(500, { ok: false, message: FAILED })
  }
}

/** POST /api/team/<companyId>/<runId>: one action on a run. Never throws. */
export async function handleAction(request: Request, companyId: string, runId: string, deps: RunnerDeps = {}): Promise<Response> {
  try {
    const refusal = refuseNonLocal(request)
    if (refusal) return refusal
    if (!COMPANY_ID.test(companyId) || !TURN_ID.test(runId)) return bad("That isn't a run this app keeps.")
    const body = await readBody(request)
    if (!body) return bad("That couldn't be read, so nothing changed.")
    switch (body.action) {
      case "start":
        if (!Array.isArray(body.items) || !body.items.every((i) => typeof i === "string")) return bad("That list couldn't be read, so nothing started.")
        return answer(await startRun(companyId, runId, body.items as string[], deps))
      case "cancel": return answer(await cancelRun(companyId, runId, deps))
      case "stop": return answer(await stopRun(companyId, runId, deps))
      case "more": return answer(await addRounds(companyId, runId, deps))
      case "approve": return answer(await approveRun(companyId, runId, deps))
      case "undo": return answer(await undoRun(companyId, runId, deps))
      case "gate":
        if (typeof body.approve !== "boolean") return bad("That answer couldn't be read, so nothing changed.")
        return answer(await settleRunGate(companyId, runId, body.approve, deps))
      default: return bad("That isn't something a run can do.")
    }
  } catch {
    return json(500, { ok: false, message: FAILED })
  }
}
