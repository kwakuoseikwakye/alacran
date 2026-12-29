import { randomUUID } from "node:crypto"
import { lstat, readFile, realpath, rm } from "node:fs/promises"
import path from "node:path"
import type { Agent } from "@/lib/adapters/types"
import { AI_EXECUTORS, canChat, type AiExecutorId } from "@/lib/ai-executors"
import { ownsRepo } from "@/lib/agent-runs/worktree"
import { chatFailure } from "@/lib/assistant/clean-stderr"
import { appendTurn, chatLockFile, COMPANY_ID, ensureChatDir, MAX_MESSAGE_LENGTH, readRecentTurns, READ_ALL, type ChatRef } from "@/lib/chat/conversation"
import { TURN_ID, type AssistantTurn, type ChatCard, type ChatTurn, type LiveAnswer, type UserTurn } from "@/lib/chat/thread"
import { hasOwnCopy } from "@/lib/chat/own-copy"
import { liveSnapshot, selectionFor, stopAnswer, type EngineDeps } from "@/lib/chat-engine/sessions"
import { capDetail, isAutonomous } from "@/lib/chat-engine/types"
import { expandMentions } from "@/lib/chat/mentions"
import { newFenceNonce } from "@/lib/company-commands/prefetch/untrusted-fence"
import { defaultExecFile } from "@/lib/default-exec-file"
import { acquireLock, releaseLock } from "@/lib/file-lock"
import { getEffectiveAgents } from "@/lib/get-effective-agents"
import { commitFile, withoutRepoHooks, type ExecFileFn } from "@/lib/git-commit-file"
import { allMet, parseChecklist, parseVerdict } from "./blocks"
import { runRoleTurn } from "./role-turn"
import { buildRoleMessage, readRoleInstructions } from "./roles"
import { teamRegistry as registry, type Controller } from "./live"
import { clearTurnBefore, isTerminal, loadRun, readTurnBefore, releaseCompanyLock, runDir, takeCompanyLock, touchTurnBefore, turnBeforeAliveAt, writeRun, writeTurnBefore, type StoreDeps } from "./store"
import { baselineContent, changedBetween, hashOf, restoreFromBaseline, saveBaseline, treeState, UNREADABLE, type TreeState } from "./tree-state"
import { CHECKLIST_ITEM_MAX_CHARS, CHECKLIST_MAX_ITEMS, MAX_ROUNDS, MORE_ROUNDS, type LineVerdict, type TeamRole, type TeamRun, type TeamStatus } from "./types"

/**
 * The team run's controller: plan, then build and check for up to MAX_ROUNDS, then Approve or Undo (spec §4.2–§4.8).
 *
 * The run's state is its run.json, written before anything moves on, so a crash leaves a truthful file. What only
 * lives while the app does — whether the loop is running, which hidden chat is answering — sits in a controller on
 * globalThis. A run that isn't finished and has no controller was cut short by a quit, and reads as stopped.
 *
 * The loop and the route actions all change run.json, so every read-modify-write goes through one promise chain
 * per run (`serial`), and each re-checks the status inside it. A role turn itself runs OUTSIDE the chain, so Stop
 * never waits twenty minutes for the turn it is stopping.
 */
export type RunnerDeps = {
  roleTurn?: typeof runRoleTurn
  store?: StoreDeps
  exec?: ExecFileFn
  agents?: () => Promise<Agent[]>
  chats?: { dataDir?: string }
  engine?: EngineDeps
  now?: () => Date
  newId?: () => string
}
type Refusal = { ok: false; status: 400 | 404 | 409; message: string }
type GateCard = Extract<ChatCard, { kind: "gate" }>

const refuse = (status: Refusal["status"], message: string): Refusal => ({ ok: false, status, message })
const NOT_FOUND = "That team run isn't here any more."
const QUIT = "Alacrán was closed while the team was working."
/** How often a builder turn shows it is alive (touches turn-before.json), so a recovery can date the quit. */
export const HEARTBEAT_MS = 5_000
const GENERIC = chatFailure("other", "The AI").message
const ROLE_NAME: Record<TeamRole, string> = { plan: "planner", build: "builder", check: "checker" }
const STATUS_OF: Record<TeamRole, TeamStatus> = { plan: "planning", build: "building", check: "checking" }
const ROLE_OF: Partial<Record<TeamStatus, TeamRole>> = { planning: "plan", building: "build", checking: "check" }
/** Auto-commit never saves these by itself: company facts, and records people own fields in. */
const NEVER_AUTO = /^(definitions|records)\//

/** What a role resumed after a gate card is told: `note` in the app's words; the approved card's words go in the fence. */
type GateNote = { note: string; approved?: { title: string; draft: string; next: string } }
/** Said when the company's lock is taken: the other run may be working, waiting on a card, or waiting for Start. */
const LOCKED = "A team is already working on something in this company. Find its card to Stop or Cancel it."

/** One read-modify-write of a run at a time, in arrival order. A throw rejects this call only, never the chain. */
function serial<T>(runId: string, fn: () => Promise<T>): Promise<T> {
  const reg = registry()
  const next = (reg.chains.get(runId) ?? Promise.resolve()).then(fn)
  const tail = next.catch(() => {})
  reg.chains.set(runId, tail)
  void tail.then(() => {
    if (reg.chains.get(runId) === tail) reg.chains.delete(runId)
  })
  return next
}

function resolve(deps: RunnerDeps) {
  const agents = deps.agents ?? getEffectiveAgents
  const chats = { dataDir: deps.chats?.dataDir }
  return {
    deps,
    roleTurn: deps.roleTurn ?? runRoleTurn,
    store: deps.store ?? {},
    chats,
    agents,
    exec: deps.exec ?? defaultExecFile,
    engine: { ...deps.engine, agents, ...(chats.dataDir ? { dataDir: chats.dataDir } : {}) } as EngineDeps,
    now: deps.now ?? (() => new Date()),
    newId: deps.newId ?? randomUUID,
  }
}
type R = ReturnType<typeof resolve>

const companyAgent = async (r: R, companyId: string) => (COMPANY_ID.test(companyId) ? (await r.agents()).find((a) => a.id === companyId) : undefined)
const save = (r: R, run: TeamRun) => writeRun({ ...run, updatedAt: r.now().toISOString() }, r.store)
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`

function track(p: Promise<unknown>) {
  const pending = registry().pending
  pending.add(p)
  void p.finally(() => pending.delete(p))
}

/** Starts (or resumes) the loop in the background. Never awaited by callers, never rejects. */
function kick(r: R, run: TeamRun, gate?: GateNote) {
  const ctl = registry().controllers.get(run.id)
  if (!ctl) return
  ctl.running = true
  track(loop(r, run.companyId, run.id, ctl, gate).catch(() => {}))
}

export async function createRun(input: { companyId: string; chatId: string; request: string }, deps: RunnerDeps = {}): Promise<{ ok: true; run: TeamRun; turn: UserTurn } | Refusal> {
  const r = resolve(deps)
  const agent = await companyAgent(r, input.companyId)
  if (!agent) return refuse(404, "I can't find that company.")
  if (typeof input.chatId !== "string" || !TURN_ID.test(input.chatId)) return refuse(400, "That chat couldn't be found, so nothing was started.")
  if (agent.kind !== "command-set") return refuse(400, "The team works only in a company this app set up, so nothing was started.")
  if (!(await ownsRepo(agent.rootPath, r.exec))) return refuse(400, "The team needs this company's folder to keep its own history of changes, so nothing was started.")
  const request = typeof input.request === "string" ? input.request.trim() : ""
  if (!request) return refuse(400, "There's nothing to send yet.")
  if (request.length > MAX_MESSAGE_LENGTH) {
    return refuse(400, `That's too long to send in one message (${MAX_MESSAGE_LENGTH.toLocaleString("en-US")} characters at most), so it's still in the box.`)
  }
  const ref: ChatRef = { companyId: agent.id, chatId: input.chatId }
  // The team builds, checks and saves in the company's own folder, which is not where this chat works.
  if (await hasOwnCopy(ref, r.chats)) return refuse(400, "The team works in the company's own folder, and this chat has its own copy. Keep or discard the copy first, or use another chat.")
  // The chat's own agent answers every role, so one that can't chat can't run a team either: the chat's sentence.
  const selection = await selectionFor(ref, r.engine)
  if (!(Object.hasOwn(AI_EXECUTORS, selection.agentId) && canChat(AI_EXECUTORS[selection.agentId as AiExecutorId]))) {
    return refuse(400, chatFailure("unsupported", AI_EXECUTORS[selection.agentId as AiExecutorId]?.label ?? "The AI").message)
  }
  if (!(await takeCompanyLock(agent.id, r.store))) return refuse(409, LOCKED)
  try {
    const lock = chatLockFile(ref, r.chats)
    await ensureChatDir(ref, r.chats)
    if (!(await acquireLock(lock))) {
      await releaseCompanyLock(agent.id, r.store)
      return refuse(409, "I'm still answering your last message, so wait for that to finish first.")
    }
    let run: TeamRun
    let turn: UserTurn
    let runId: string | undefined
    try {
      const at = r.now().toISOString()
      runId = r.newId()
      // Live before it is on disk, so a readRun in between never takes it for a run cut short by a quit.
      registry().controllers.set(runId, { companyId: agent.id, chatId: input.chatId, running: false, stopRequested: false, owesFinish: false })
      turn = { v: 1, id: r.newId(), role: "user", text: request, at, team: runId }
      run = {
        v: 1, id: runId, companyId: agent.id, chatId: input.chatId, turnId: turn.id, request, selection, status: "planning",
        checklist: [], verdicts: [], round: 0, maxRounds: MAX_ROUNDS, turns: [], touched: {}, builderPaths: [], ranCommand: false, outsideText: false,
        dirtyAtStart: [], createdAt: at, updatedAt: at,
      }
      await writeRun(run, r.store)
      await appendTurn(ref, turn, r.chats)
    } catch (err) {
      if (runId) registry().controllers.delete(runId)
      throw err
    } finally {
      await releaseLock(lock)
    }
    kick(r, run)
    return { ok: true, run, turn }
  } catch (err) {
    await releaseCompanyLock(agent.id, r.store).catch(() => {})
    throw err
  }
}

export async function startRun(companyId: string, runId: string, items: string[], deps: RunnerDeps = {}): Promise<{ ok: true } | Refusal> {
  const r = resolve(deps)
  if (!Array.isArray(items) || !items.every((s) => typeof s === "string")) return refuse(400, "The checklist couldn't be read, so the team didn't start.")
  const lines = items.map((s) => s.trim()).filter(Boolean)
  if (lines.length === 0) return refuse(400, "The checklist needs at least one line.")
  if (lines.length > CHECKLIST_MAX_ITEMS) return refuse(400, `The checklist can have at most ${CHECKLIST_MAX_ITEMS} lines.`)
  if (lines.some((s) => s.length > CHECKLIST_ITEM_MAX_CHARS)) return refuse(400, `Each line can be at most ${CHECKLIST_ITEM_MAX_CHARS} characters.`)
  const res = await serial(runId, async () => {
    const run = await loadRun(companyId, runId, r.store)
    if (!run) return refuse(404, NOT_FOUND)
    if (run.status !== "awaiting-start") return refuse(409, "The team isn't waiting for Start any more.")
    const ctl = registry().controllers.get(runId)
    if (!ctl) return refuse(409, QUIT)
    const agent = await companyAgent(r, companyId)
    if (!agent) return refuse(404, "I can't find that company.")
    const state = await treeState(agent.rootPath, r.exec)
    await saveBaseline(agent.rootPath, path.join(runDir(companyId, runId, r.store), "baseline"), state)
    const next: TeamRun = { ...run, status: "building", round: 1, checklist: lines.map((text, i) => ({ id: i + 1, text })), dirtyAtStart: [...state.keys()].sort() }
    await save(r, next)
    ctl.running = true
    return next
  })
  if ("ok" in res) return res
  kick(r, res)
  return { ok: true }
}

export async function cancelRun(companyId: string, runId: string, deps: RunnerDeps = {}): Promise<{ ok: true } | Refusal> {
  const r = resolve(deps)
  const res = await serial(runId, async () => {
    const run = await loadRun(companyId, runId, r.store)
    if (!run) return refuse(404, NOT_FOUND)
    if (run.status !== "awaiting-start") return refuse(409, "The team has already started, so press Stop instead.")
    const next: TeamRun = { ...run, status: "cancelled", reason: "You cancelled it." }
    await save(r, next)
    return next
  })
  if ("ok" in res) return res
  await finish(r, res)
  return { ok: true }
}

export async function stopRun(companyId: string, runId: string, deps: RunnerDeps = {}): Promise<{ ok: true } | Refusal> {
  const r = resolve(deps)
  const res = await serial(runId, async () => {
    const run = await loadRun(companyId, runId, r.store)
    if (!run) return refuse(404, NOT_FOUND)
    if (isTerminal(run.status)) return refuse(409, "The team has already stopped.")
    const next: TeamRun = { ...run, status: "stopped", reason: "You pressed Stop.", pendingGate: undefined }
    await save(r, next)
    const ctl = registry().controllers.get(runId)
    const chatId = ctl?.activeChatId ?? run.activeChatId
    if (ctl) ctl.stopRequested = true
    if (chatId) stopAnswer({ companyId, chatId })
    // A running loop is mid-turn: it records what the turn changed, then finishes the run itself.
    if (ctl?.running) {
      ctl.owesFinish = true
      return null
    }
    return next
  })
  if (res && "ok" in res) return res
  if (res) await finish(r, res)
  return { ok: true }
}

export async function addRounds(companyId: string, runId: string, deps: RunnerDeps = {}): Promise<{ ok: true } | Refusal> {
  const r = resolve(deps)
  const res = await serial(runId, async () => {
    const run = await loadRun(companyId, runId, r.store)
    if (!run) return refuse(404, NOT_FOUND)
    if (run.status !== "out-of-rounds" || run.resolution) return refuse(409, "More rounds are only for a team that ran out of rounds.")
    if (!(await takeCompanyLock(companyId, r.store))) return refuse(409, LOCKED)
    const next: TeamRun = { ...run, status: "building", reason: undefined, round: run.round + 1, maxRounds: run.maxRounds + MORE_ROUNDS }
    try {
      await save(r, next)
    } catch (err) {
      await releaseCompanyLock(companyId, r.store).catch(() => {})
      throw err
    }
    registry().controllers.set(runId, { companyId, chatId: run.chatId, running: true, stopRequested: false, owesFinish: false })
    return next
  })
  if ("ok" in res) return res
  kick(r, res)
  return { ok: true }
}

export async function settleRunGate(companyId: string, runId: string, approve: boolean, deps: RunnerDeps = {}): Promise<{ ok: true } | Refusal> {
  const r = resolve(deps)
  const res = await serial(runId, async () => {
    const run = await loadRun(companyId, runId, r.store)
    if (!run) return refuse(404, NOT_FOUND)
    if (run.status !== "waiting" || !run.pendingGate) return refuse(409, "The team isn't waiting on a card.")
    const ctl = registry().controllers.get(runId)
    if (!ctl) return refuse(409, QUIT)
    const { role, card } = run.pendingGate
    // The resumed role is a new session that never saw the card, so an approval carries the card itself (the
    // agent's words, fenced); the instruction around it is the app's. The outward step stays the person's.
    const gate: GateNote = approve
      ? {
          note: "The person approved the card below (Approved card, in the fenced section) as the finished draft. They will take that step themselves, whether it is sending, publishing, paying or granting access. Do not take it. Carry on with the rest of the checklist.",
          approved: { title: card.title, draft: card.draft, next: card.next },
        }
      : { note: `The person said no to: ${card.title.replace(/\s+/g, " ").replaceAll('"', "'").slice(0, 120)}. Don't try another way.` }
    const next: TeamRun = { ...run, status: STATUS_OF[role], pendingGate: undefined }
    await save(r, next)
    ctl.running = true
    return { next, gate }
  })
  if ("ok" in res) return res
  kick(r, res.next, res.gate)
  return { ok: true }
}

/** Approve and Undo: a finished run nobody has settled, whose loop is done writing. */
function unsettled(run: TeamRun): Refusal | null {
  if (!isTerminal(run.status)) return refuse(409, "The team is still working, so there's nothing to save or undo yet.")
  if (run.resolution) return refuse(409, "That's already been settled.")
  if (registry().controllers.get(run.id)?.running) return refuse(409, "The team is still finishing. Try again in a moment.")
  return null
}

async function approve(r: R, companyId: string, runId: string, auto: boolean): Promise<{ ok: true } | Refusal> {
  return serial(runId, async () => {
    const run = await loadRun(companyId, runId, r.store)
    if (!run) return refuse(404, NOT_FOUND)
    const refused = unsettled(run)
    if (refused) return refused
    const agent = await companyAgent(r, companyId)
    if (!agent) return refuse(404, "I can't find that company.")
    // Only paths that differ from HEAD now: one created and deleted inside the run is not a path git knows.
    const now = await treeState(agent.rootPath, r.exec)
    const paths = Object.keys(run.touched).filter((p) => now.has(p)).sort()
    // As Undo does: a file changed since the run last left it (or since the last refusal) is not what the person
    // looked at. Nothing is saved, and what it is now is pinned: the card re-reads the diff, and the next Approve
    // accepts exactly that. Undo keeps comparing with `touched`, so it still never overwrites the person's edit.
    const pinned = { ...run.touched, ...run.reviewed }
    if (paths.some((p) => now.get(p) !== pinned[p])) {
      const reviewed = Object.fromEntries(paths.map((p) => [p, now.get(p) ?? null]))
      if (!auto) {
        await save(r, { ...run, reviewed })
        return refuse(409, "A file changed after the team finished. Look at the changes again.")
      }
      await save(r, { ...run, reviewed, heldBecause: "A file changed after the team finished, so it waits for your OK." })
      return refuse(409, "held")
    }
    try {
      // Nobody is watching an auto-commit, so the repo's own hooks don't run (same as the chat's Auto sweep).
      await commitFile(agent.rootPath, paths, `Team: ${run.request.replace(/\s+/g, " ").slice(0, 60)}`, auto ? withoutRepoHooks(r.exec) : r.exec)
    } catch {
      return refuse(409, "Those changes couldn't be saved, so nothing changed. Try again.")
    }
    await save(r, { ...run, resolution: auto ? "auto-approved" : "approved" })
    return { ok: true as const }
  })
}

export async function approveRun(companyId: string, runId: string, deps: RunnerDeps = {}): Promise<{ ok: true } | Refusal> {
  return approve(resolve(deps), companyId, runId, false)
}

export async function undoRun(companyId: string, runId: string, deps: RunnerDeps = {}): Promise<{ ok: true; leftAlone: string[] } | Refusal> {
  const r = resolve(deps)
  return serial(runId, async () => {
    const run = await loadRun(companyId, runId, r.store)
    if (!run) return refuse(404, NOT_FOUND)
    const refused = unsettled(run)
    if (refused) return refused
    const agent = await companyAgent(r, companyId)
    if (!agent) return refuse(404, "I can't find that company.")
    const restore: string[] = []
    const leftAlone: string[] = []
    // A file someone changed since the run last left it is theirs now: never overwritten.
    for (const [rel, hash] of Object.entries(run.touched)) ((await hashOf(agent.rootPath, rel)) === hash ? restore : leftAlone).push(rel)
    try {
      leftAlone.push(...(await restoreFromBaseline(agent.rootPath, path.join(runDir(companyId, runId, r.store), "baseline"), restore, r.exec)))
    } catch (err) {
      if (err instanceof Error && err.message === UNREADABLE) return refuse(409, UNREADABLE)
      throw err
    }
    leftAlone.sort()
    await save(r, { ...run, resolution: "undone", leftAlone })
    return { ok: true as const, leftAlone }
  })
}

export async function readRun(companyId: string, runId: string, deps: RunnerDeps = {}): Promise<(TeamRun & { live: LiveAnswer | null }) | null> {
  const r = resolve(deps)
  let run = await loadRun(companyId, runId, r.store)
  if (!run) return null
  if (!isTerminal(run.status) && !registry().controllers.has(runId)) {
    // Not finished, and nothing in this process is running it: the app quit mid-run.
    const quit = await serial(runId, async () => {
      const cur = await loadRun(companyId, runId, r.store)
      if (!cur || isTerminal(cur.status) || registry().controllers.has(runId)) return { run: cur, quit: false }
      // A builder turn cut short never measured itself: what changed since it began is the run's, for Undo.
      // A file that landed after the app's last sign of life may be the person's: never claimed, so Undo can't
      // overwrite or delete it. The turn's own last few seconds are left out with it, and the card names them all.
      // Deletions can't be dated and are claimed: Undo putting a deleted file back destroys nothing.
      const touched = { ...cur.touched }
      let later: string[] = []
      const before = await readTurnBefore(companyId, runId, r.store)
      const aliveAt = before && (await turnBeforeAliveAt(companyId, runId, r.store))
      const agent = before && (await companyAgent(r, companyId))
      if (before && agent) {
        const turn: Record<string, string | null> = {}
        await treeState(agent.rootPath, r.exec).then(async (now) => {
          await addChanges(agent.rootPath, before, now, turn)
          later = await landedAfter(agent.rootPath, Object.keys(turn).sort(), aliveAt?.getTime() ?? 0, r.exec)
          for (const [rel, hash] of Object.entries(turn)) if (!later.includes(rel)) touched[rel] = hash
        }).catch(() => {})
      }
      const reason = later.length ? `${QUIT} These changed around or after that, so they were left as they are: ${later.join(", ")}` : QUIT
      const next: TeamRun = { ...cur, touched, status: "stopped", reason, activeChatId: undefined, pendingGate: undefined }
      await save(r, next)
      if (before) await clearTurnBefore(companyId, runId, r.store).catch(() => {})
      return { run: next, quit: true }
    })
    if (!quit.run) return null
    run = quit.run
    if (quit.quit) await finish(r, run)
  }
  const ctl = registry().controllers.get(runId)
  const live = run.activeChatId && ctl?.running ? liveSnapshot({ companyId, chatId: run.activeChatId }) : null
  return { ...run, live }
}

/** Adds each path that changed between two states to `into`, at the hash it has now (null: gone). */
async function addChanges(root: string, before: TreeState, after: TreeState, into: Record<string, string | null>): Promise<void> {
  for (const p of changedBetween(before, after)) into[p] = after.has(p) ? (after.get(p) ?? null) : await hashOf(root, p)
}

/**
 * The paths that reached this folder after `at` (ms). Dated by ctime as well as mtime: a file copied or moved in keeps
 * its old mtime, and its ctime can't be set. A folder moved in keeps both on the files inside it and only the folder's
 * own ctime moves, so a file git doesn't know (the kind Undo deletes) is dated by its parent folders too.
 */
async function landedAfter(root: string, rels: string[], at: number, exec: ExecFileFn): Promise<string[]> {
  if (!rels.length) return []
  const known = new Set((await exec("git", ["--literal-pathspecs", "-C", root, "ls-files", "-z", "--", ...rels])).stdout.split("\0"))
  const changedAt = (rel: string) => lstat(path.join(root, rel)).then((s) => Math.max(s.mtimeMs, s.ctimeMs), () => null)
  const out: string[] = []
  for (const rel of rels) {
    const own = await changedAt(rel)
    if (own === null) continue // gone: nothing to date
    const times = [own]
    if (!known.has(rel)) for (let dir = path.dirname(rel); dir !== "."; dir = path.dirname(dir)) times.push((await changedAt(dir)) ?? 0)
    if (Math.max(...times) > at) out.push(rel)
  }
  return out
}

/** Reads a file inside the company, never through a link: null when missing, a link, or not a file. */
async function readInside(root: string, rel: string): Promise<string | null> {
  try {
    const abs = path.join(root, rel)
    if (!(await lstat(abs)).isFile()) return null
    const [real, top] = await Promise.all([realpath(abs), realpath(root)])
    return real.startsWith(top + path.sep) ? await readFile(real, "utf8") : null
  } catch {
    return null
  }
}

export async function runDiff(companyId: string, runId: string, deps: RunnerDeps = {}): Promise<Array<{ path: string; before: string | null; after: string | null }> | null> {
  const r = resolve(deps)
  const run = await loadRun(companyId, runId, r.store)
  const agent = run && (await companyAgent(r, companyId))
  if (!run || !agent) return null
  const dir = path.join(runDir(companyId, runId, r.store), "baseline")
  const rows = []
  try {
    for (const rel of Object.keys(run.touched).sort()) {
      const before = await baselineContent(agent.rootPath, dir, rel, r.exec)
      rows.push({ path: rel, before: before ? before.toString("utf8") : null, after: await readInside(agent.rootPath, rel) })
    }
  } catch {
    return null // the saved copy can't be read
  }
  return rows
}

// ---- the loop ----

/** Null when a finished run at Auto saves itself; otherwise why it waits for the person. Undefined: not a run that could. */
function heldBecause(run: TeamRun): string | null | undefined {
  if (run.status !== "done" || !isAutonomous(run.selection.level)) return undefined
  if (run.ranCommand) return "A command ran during the run, so it waits for your OK."
  if (run.outsideText) return "The team brought in text from outside the company, so it waits for your OK."
  if (Object.keys(run.touched).some((p) => NEVER_AUTO.test(p))) return "The team changed company facts or records, so it waits for your OK."
  // A file the person had unsaved changes in would be committed with the run's: they look first.
  if (run.dirtyAtStart.some((p) => Object.hasOwn(run.touched, p))) return "The team changed a file you had unsaved changes in, so it waits for your OK."
  // A change no builder step made is someone else's (another chat, the person's editor) or can't be told apart: never saved on a guess.
  if (Object.keys(run.touched).some((p) => !run.builderPaths?.includes(p))) return "Some files changed that the team's builder didn't change itself, so it waits for your OK."
  return null
}

function outcomeLine(run: TeamRun): string {
  if (run.status === "done") return `The team finished in ${plural(run.round, "round")}: ${plural(Object.keys(run.touched).length, "file")} changed.`
  return `The team stopped: ${run.reason ?? GENERIC}`
}

/** The parent chat's one line about how the run ended: the app's words, no AI. */
async function outcomeTurn(r: R, run: TeamRun): Promise<void> {
  const ref: ChatRef = { companyId: run.companyId, chatId: run.chatId }
  const turn: AssistantTurn = {
    v: 1, id: r.newId(), role: "assistant", replyTo: run.turnId, status: "finished", text: outcomeLine(run),
    sources: [], cards: [], executorId: run.selection.agentId, at: r.now().toISOString(), local: true,
  }
  const lock = chatLockFile(ref, r.chats)
  // ponytail: if the chat is answering right now its lock is held; the line is appended anyway (one O_APPEND
  // write, read back by replyTo, so it can't tear the answer). Queue it behind the lock if ordering ever matters.
  const held = await acquireLock(lock).catch(() => false)
  try {
    await appendTurn(ref, turn, r.chats)
  } finally {
    if (held) await releaseLock(lock)
  }
}

/** A run reached a terminal status: auto-commit if it may, say how it ended, and free the company. Never throws. */
async function finish(r: R, run: TeamRun): Promise<void> {
  // The company lock is this run's only while this process runs it. A run found cut short by a quit holds nothing
  // here: its dead writer's lock is already collectable, and the lock file may now be another run's.
  const owned = registry().controllers.delete(run.id)
  try {
    const held = heldBecause(run)
    if (held === null) await approve(r, run.companyId, run.id, true).catch(() => {})
    else if (held) {
      await serial(run.id, async () => {
        const cur = await loadRun(run.companyId, run.id, r.store)
        if (cur && !cur.resolution) await save(r, { ...cur, heldBecause: held })
      }).catch(() => {})
    }
    await outcomeTurn(r, run).catch(() => {})
  } finally {
    if (owned) await releaseCompanyLock(run.companyId, r.store).catch(() => {})
  }
}

/** Inside `serial`: the loop is done. Returns the run if this exit must finish it (the loop ended it, or Stop left that to it). */
function exitLoop(ctl: Controller, run: TeamRun | null, endedIt: boolean): TeamRun | null {
  ctl.running = false
  const owes = ctl.owesFinish
  ctl.owesFinish = false
  return run && isTerminal(run.status) && (endedIt || owes) ? run : null
}

async function loop(r: R, companyId: string, runId: string, ctl: Controller, gate?: GateNote): Promise<void> {
  let note = gate
  try {
    for (;;) {
      const next = await serial(runId, async () => {
        const run = await loadRun(companyId, runId, r.store)
        const role = run ? ROLE_OF[run.status] : undefined
        if (!run || !role) return { exit: exitLoop(ctl, run, false) }
        return { run, role }
      })
      if ("exit" in next) {
        if (next.exit) await finish(r, next.exit)
        return
      }
      const agent = await companyAgent(r, companyId)
      if (!agent) throw new Error("The company is gone.")
      const ended = await oneTurn(r, agent.rootPath, next.run, next.role, ctl, note)
      note = undefined
      if (ended !== undefined) {
        if (ended) await finish(r, ended)
        return
      }
    }
  } catch {
    // Anything unexpected ends the run as failed, in the chat's own words. Nothing is retried.
    const failed = await serial(runId, async () => {
      const run = await loadRun(companyId, runId, r.store)
      if (!run || isTerminal(run.status)) return exitLoop(ctl, run, false)
      const next: TeamRun = { ...run, status: "failed", reason: GENERIC, activeChatId: undefined }
      await save(r, next)
      return exitLoop(ctl, next, true)
    }).catch(() => ((ctl.running = false), null))
    if (failed) await finish(r, failed)
  }
}

/** What the builder fixes next: the checker's unmet lines, and a failed test run as its own line. */
function unmetOf(run: TeamRun): LineVerdict[] {
  const unmet = run.verdicts.filter((v) => !v.met)
  if (run.tests?.ran && !run.tests.passed) unmet.push({ id: 0, met: false, evidence: `The tests failed: ${run.tests.summary}` })
  return unmet
}

/**
 * One role turn and what follows from it. Returns undefined to go on to the next turn; otherwise the loop exits,
 * with the run when this exit must finish it.
 */
async function oneTurn(r: R, root: string, run: TeamRun, role: TeamRole, ctl: Controller, gate?: GateNote): Promise<TeamRun | null | undefined> {
  const { companyId, id: runId } = run
  // `/name` and `@file` written out as in an ordinary chat (mentions.ts); the run keeps the request as typed.
  const request = (await expandMentions(run.request, root)).message
  const base = { role, instructions: await readRoleInstructions(root, role), nonce: newFenceNonce(), request, ...(gate ? { gateNote: gate.note } : {}), ...(gate?.approved ? { approved: gate.approved } : {}) }
  const checkDir = path.join(runDir(companyId, runId, r.store), `check-${run.round}`)
  let before: TreeState | null = null
  let parentTurns: ChatTurn[] | undefined
  let message: string
  if (role === "plan") {
    // Seeded like an ordinary chat turn: the history before the request.
    const all = await readRecentTurns({ companyId, chatId: run.chatId }, READ_ALL, r.chats)
    const at = all.findIndex((t) => t.id === run.turnId)
    parentTurns = at === -1 ? all : all.slice(0, at)
    // The planner changes nothing; measured anyway, since nothing else would notice if it did.
    before = await treeState(root, r.exec)
    message = buildRoleMessage(base)
  } else if (role === "build") {
    before = await treeState(root, r.exec)
    // On disk before the turn starts, so a quit mid-turn still knows what the turn changed.
    await writeTurnBefore(companyId, runId, before, r.store)
    message = buildRoleMessage({ ...base, checklist: run.checklist, unmet: unmetOf(run) })
  } else {
    before = await treeState(root, r.exec)
    await rm(checkDir, { recursive: true, force: true })
    await saveBaseline(root, checkDir, before)
    const paths = Object.keys(run.touched).sort()
    // No paths must never reach git: `git diff HEAD --` with nothing after it is every change in the folder.
    const diff = paths.length ? capDetail((await r.exec("git", ["-C", root, "diff", "--no-color", "HEAD", "--", ...paths])).stdout) : ""
    message = buildRoleMessage({ ...base, checklist: run.checklist, changed: { paths, diff } })
  }

  // Stop pressed after the loop chose this turn: nothing is started.
  if (ctl.stopRequested) return serial(runId, async () => exitLoop(ctl, await loadRun(companyId, runId, r.store), false))

  // What the turn changed, measured from git, whatever the answer says — even when it was stopped or threw.
  const touched: Record<string, string | null> = {}
  let voided = false
  let keptChanges: string[] = []
  let planChanged: string[] = []
  let after: TreeState | null = null
  const measure = async () => {
    if (!before) return
    after = await treeState(root, r.exec)
    const changed = changedBetween(before, after)
    if (role === "build") {
      await addChanges(root, before, after, touched)
    } else if (role === "plan") {
      // There is no baseline yet, and whose those changes are can't be known: named, never put back.
      planChanged = changed
    } else if (changed.length) {
      // The checker changes nothing, so any change voids the check. Only the run's own files go back to how the
      // check found them: anything else may be another writer's (spec §4.7), so it is kept and named.
      // Gitignored output never shows up here.
      // ponytail: a path restore refuses (the checker made a link) stays as it is; fail the run on it if that ever happens.
      voided = true
      await restoreFromBaseline(root, checkDir, changed.filter((p) => Object.hasOwn(run.touched, p)), r.exec)
      keptChanges = changed.filter((p) => !Object.hasOwn(run.touched, p))
    }
  }

  ctl.activeChatId = undefined
  let result: Awaited<ReturnType<R["roleTurn"]>>
  const beat = role === "build" ? setInterval(() => void touchTurnBefore(companyId, runId, r.now(), r.store).catch(() => {}), HEARTBEAT_MS) : undefined
  beat?.unref?.()
  try {
    result = await r.roleTurn(
    {
      companyId, runId, role, selection: run.selection, message, ...(parentTurns ? { parentTurns } : {}),
      onChat: (chatId) => {
        ctl.activeChatId = chatId
        // Stop pressed just before this turn's session existed: stop it as soon as it does (sendMessage reserves it synchronously).
        if (ctl.stopRequested) queueMicrotask(() => stopAnswer({ companyId, chatId }))
        void serial(runId, async () => {
          const cur = await loadRun(companyId, runId, r.store)
          if (!cur) return
          await save(r, { ...cur, activeChatId: chatId, turns: [...cur.turns, { role, round: cur.round, chatId, startedAt: r.now().toISOString() }] })
        }).catch(() => {})
      },
    },
    { engine: r.engine, store: r.store, ...(r.deps.now ? { now: r.deps.now } : {}) },
    )
  } catch (err) {
    // The loop fails the run; what the builder wrote first stays the run's, for Undo.
    const measured = await measure().then(() => true, () => false)
    const kept = !Object.keys(touched).length || (await serial(runId, async () => {
      const cur = await loadRun(companyId, runId, r.store)
      if (cur) await save(r, { ...cur, touched: { ...cur.touched, ...touched } })
    }).then(() => true, () => false))
    // Kept only while what the turn changed isn't in run.json yet.
    if (role === "build" && measured && kept) await clearTurnBefore(companyId, runId, r.store).catch(() => {})
    throw err
  } finally {
    clearInterval(beat)
  }
  await measure()

  const ended = await serial(runId, async () => {
    const cur = await loadRun(companyId, runId, r.store)
    if (!cur) return exitLoop(ctl, null, false)
    const at = r.now().toISOString()
    const turns = cur.turns.some((t) => t.chatId === result.chatId) ? cur.turns : [...cur.turns, { role, round: cur.round, chatId: result.chatId, startedAt: at }]
    const next: TeamRun = { ...cur, touched: { ...cur.touched, ...touched }, ranCommand: cur.ranCommand || result.ranCommand, activeChatId: undefined }
    if (role === "build") next.builderPaths = [...new Set([...(cur.builderPaths ?? []), ...result.changedPaths])].sort()
    const outcome = (o: NonNullable<TeamRun["turns"][number]["outcome"]>) => {
      const kept = o === "voided" && keptChanges.length ? { keptChanges } : {}
      next.turns = turns.map((t) => (t.chatId === result.chatId ? { ...t, endedAt: at, outcome: o, ...kept } : t))
    }
    const end = (status: TeamStatus, reason: string) => Object.assign(next, { status, reason })

    // Stopped (or otherwise ended) by someone else while this turn ran: record it and leave.
    if (cur.status !== STATUS_OF[role]) {
      outcome("stopped")
      await save(r, next)
      return exitLoop(ctl, next, false)
    }
    const answer = result.answer
    const pending = answer.cards.find((c): c is GateCard => c.kind === "gate" && c.outcome === "pending")
    if (planChanged.length) {
      outcome("finished")
      end("failed", `The planner changed files, so the team stopped: ${planChanged.join(", ")}`)
    } else if (result.outside) {
      outcome("outside")
      next.outsideText = true
      end("outside-text", `The ${ROLE_NAME[role]} brought in text from outside the company, so the team stopped.`)
    } else if (result.timedOut) {
      outcome("timeout")
      end("failed", "This step ran out of time.")
    } else if (answer.status === "failed") {
      outcome("failed")
      end("failed", answer.failure?.message ?? GENERIC)
    } else if (answer.status === "stopped") {
      // Not Stop (that changes the status first): the session's idle limit closed it while a card waited.
      outcome("stopped")
      end("stopped", "The team waited too long for an answer on a card.")
    } else if (pending) {
      outcome("finished")
      next.status = "waiting"
      next.pendingGate = { role, card: pending }
    } else if (role === "plan") {
      outcome("finished")
      const checklist = parseChecklist(answer.text)
      if (!checklist) end("failed", "The planner didn't write a checklist I could read.")
      // What the person has unsaved now, so the card can warn before Start (Start takes it again; that one counts).
      else Object.assign(next, { checklist, status: "awaiting-start", dirtyAtStart: [...(after ?? new Map()).keys()].sort() })
    } else if (role === "build") {
      outcome("finished")
      next.status = "checking"
    } else if (voided) {
      outcome("voided")
      const voids = next.turns.filter((t) => t.role === "check" && t.round === cur.round && t.outcome === "voided").length
      // Once: the check runs again with the folder put back. Twice: the team stops.
      if (voids >= 2) end("failed", "The checker changed files twice, so the team stopped.")
    } else {
      outcome("finished")
      const verdict = parseVerdict(answer.text, cur.checklist)
      if (!verdict) end("failed", "The checker didn't give a verdict I could read.")
      else {
        Object.assign(next, { verdicts: verdict.lines, tests: verdict.tests })
        const unmet = verdict.lines.filter((l) => !l.met).length
        if (allMet(verdict)) next.status = "done"
        else if (cur.round < cur.maxRounds) Object.assign(next, { status: "building", round: cur.round + 1 })
        else end("out-of-rounds", unmet ? `${unmet} of ${verdict.lines.length} lines aren't met after ${plural(cur.maxRounds, "round")}.` : `The tests still fail after ${plural(cur.maxRounds, "round")}.`)
      }
    }
    await save(r, next)
    if (ROLE_OF[next.status]) return undefined
    return exitLoop(ctl, next, true)
  })
  // The turn's changes are in run.json now (or the run is gone): nothing left to recover from.
  if (role === "build") await clearTurnBefore(companyId, runId, r.store).catch(() => {})
  return ended
}

/** Test seam: waits for every background loop to settle. */
export async function _drainForTests(): Promise<void> {
  const pending = registry().pending
  while (pending.size) await Promise.all([...pending])
}

/** Test seam: forgets every live controller, as a relaunch would. */
export function _resetForTests(): void {
  registry().controllers.clear()
}
