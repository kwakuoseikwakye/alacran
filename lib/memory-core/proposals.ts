import { randomUUID } from "node:crypto"
import { chmod, lstat, mkdir, readFile, readdir, realpath, rename, stat, writeFile } from "node:fs/promises"
import path from "node:path"
import type { Agent } from "@/lib/adapters/types"
import { getEffectiveAgents } from "@/lib/get-effective-agents"
import { dataPath } from "@/lib/data-dir"
import { acquireLock, releaseLock } from "@/lib/file-lock"
import { acquireRunLock, releaseRunLock } from "@/lib/company-commands/run-lock"
import { pendingClaimedPaths } from "@/lib/company-commands/pending-claims"
import { COMPANY_COMMANDS_DATA_DIR } from "@/lib/company-commands/paths"
import { commitFile, type ExecFileFn } from "@/lib/git-commit-file"
import { defaultExecFile } from "@/lib/default-exec-file"
import { looksLikeCredential } from "@/lib/os/preferences/outcomes"
import { BUNDLED_ONTOLOGY_STARTER } from "@/lib/save-company-ontology-impl"
import { COMPANY_FILE, OTHER_FACTS_KEY, applyFactChanges, fieldLabel, readFacts, starterCompanyFile, type Fact } from "./company-file"
import { OUTSIDE_TEXT_DIRS } from "@/lib/outside-text"
import { isUnfilled } from "./unfilled"
import { hidesText } from "@/lib/hidden-text"

/**
 * The memory core: what a company knows, and changes to it that wait for the
 * person's yes. No UI and no chat assumptions — the chat, Approvals and later an
 * outside bot all call these same functions with a company id and a change.
 *
 * A proposal lives in the app's data folder, never in the company folder, so
 * suggesting something changes nothing the company can see until Keep. Keep is
 * the one writer: a range edit of exactly the target line, then a commit of
 * exactly that one file.
 */

/** Where a suggestion came from: a chat the person had, or a routine's unattended run. */
export type ProposalOrigin = "chat" | "routine"
export type ProposalStatus = "pending" | "kept" | "discarded"
export type ProposalChange = { field: string; was: string; now: string }
export type ProposalRecord = {
  id: string
  companyId: string
  /** Always COMPANY_FILE; checked again on Keep, so a tampered record cannot aim a write elsewhere. */
  file: string
  /** A list, so one card can keep several fields together. */
  changes: ProposalChange[]
  reason: string
  /** The person's own words, only once the caller verified they said them. */
  quote?: string
  source?: string
  /** The cited source is text someone outside the company sent. */
  outside: boolean
  origin: ProposalOrigin
  /** The chat it was suggested in, so its card shows there; absent for a routine or a legacy record. */
  chatId?: string
  createdAt: string
  status: ProposalStatus
  decidedAt?: string
  kept?: string[]
  committed?: boolean
}

export type ProposalView = {
  id: string
  status: ProposalStatus
  changes: Array<{ field: string; label: string; was: string; wasText: string; now: string }>
  because: string
  quote?: string
  outside: boolean
  sourceName?: string
  /** Suggested during a routine's unattended run, not a chat the person had. Absent for chat. */
  fromRoutine?: true
  /** The chat it was suggested in (shape-checked). */
  chatId?: string
  createdAt: string
  decidedAt?: string
  committed?: boolean
}

export type MemoryFile = { path: string; kind: "decision" | "note"; date?: string }
export type CompanyMemory = { facts: Array<Fact & { label: string }>; factsReason?: string; files: MemoryFile[] }

export type RefusalCode =
  | "unknown-company"
  | "not-command-set"
  | "invalid"
  | "credential"
  | "unparseable"
  | "unchanged"
  | "busy"
  | "not-found"
  | "changed"
  | "unsafe"
  | "failed"
export type CoreRefusal = { ok: false; code: RefusalCode; message: string }

export type MemoryCoreDeps = {
  agents?: () => Promise<Agent[]>
  storeDir?: string
  runDataRoot?: string
  execFile?: ExecFileFn
  now?: () => Date
  newId?: () => string
  sleep?: (ms: number) => Promise<void>
  starterPath?: string
}

const resolve = (deps: MemoryCoreDeps = {}) => ({
  agents: deps.agents ?? getEffectiveAgents,
  storeDir: deps.storeDir ?? dataPath("memory-proposals"),
  runDataRoot: deps.runDataRoot ?? COMPANY_COMMANDS_DATA_DIR,
  execFile: deps.execFile ?? defaultExecFile,
  now: deps.now ?? (() => new Date()),
  newId: deps.newId ?? randomUUID,
  sleep: deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms))),
  starterPath: deps.starterPath ?? BUNDLED_ONTOLOGY_STARTER,
})
type Deps = ReturnType<typeof resolve>

export const MAX_VALUE_LENGTH = 500
const MAX_CHANGES = 10
const MAX_NOTE = 300
const KEPT_HISTORY = 200
/** C0 and C1 controls, DEL, the line and paragraph separators and the BOM: none belongs in a one-line fact. */
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\ufeff]/
// The store's folder is named after the id, so the id must be a plain segment.
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/

const refuse = (code: RefusalCode, message: string): CoreRefusal => ({ ok: false, code, message })
const BUSY = refuse("busy", "Another save for this company is still finishing, so press Keep again in a moment.")

// ---------- the store ----------

const STORE_FILE = "proposals.json"
/** A chat id's shape (lib/chat/thread.ts's TURN_ID; the core imports nothing from the chat, and a test keeps the two equal). */
export const CHAT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type Store = { v: 1; proposals: ProposalRecord[] }

function isRecord(r: unknown): r is ProposalRecord {
  const o = r as ProposalRecord
  return (
    typeof o === "object" && o !== null &&
    typeof o.id === "string" && typeof o.companyId === "string" && typeof o.file === "string" &&
    Array.isArray(o.changes) && o.changes.every((c) => c && typeof c.field === "string" && typeof c.was === "string" && typeof c.now === "string") &&
    typeof o.reason === "string" && ["pending", "kept", "discarded"].includes(o.status) && typeof o.createdAt === "string"
  )
}

function parseStore(raw: string): Store | null {
  try {
    const o = JSON.parse(raw) as Store
    return o && o.v === 1 && Array.isArray(o.proposals) ? { v: 1, proposals: o.proposals.filter(isRecord) } : null
  } catch {
    return null
  }
}

const storeFile = (d: Deps, companyId: string) => path.join(d.storeDir, companyId, STORE_FILE)

/** For lists and counts: anything unreadable is "nothing waiting", never a throw. */
async function peekStore(d: Deps, companyId: string): Promise<ProposalRecord[]> {
  if (!SAFE_ID.test(companyId)) return []
  try {
    return parseStore(await readFile(storeFile(d, companyId), "utf-8"))?.proposals ?? []
  } catch {
    return []
  }
}

/** Under the lock. A file that won't parse is moved aside, never overwritten. */
async function loadStore(d: Deps, companyId: string): Promise<Store> {
  const file = storeFile(d, companyId)
  let raw: string
  try {
    raw = await readFile(file, "utf-8")
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return { v: 1, proposals: [] }
    throw err
  }
  const store = parseStore(raw)
  if (store) return store
  await rename(file, `${file}.unreadable-${d.newId()}`)
  return { v: 1, proposals: [] }
}

async function saveStore(d: Deps, companyId: string, store: Store): Promise<void> {
  const pending = store.proposals.filter((p) => p.status === "pending")
  const decided = store.proposals.filter((p) => p.status !== "pending").slice(-KEPT_HISTORY)
  const keep = new Set([...pending, ...decided])
  const file = storeFile(d, companyId)
  const tmp = `${file}.${d.newId()}.tmp`
  await writeFile(tmp, JSON.stringify({ v: 1, proposals: store.proposals.filter((p) => keep.has(p)) }), { mode: 0o600 })
  await rename(tmp, file)
}

async function withStoreLock<T>(d: Deps, companyId: string, fn: () => Promise<T>): Promise<T | CoreRefusal> {
  const dir = path.join(d.storeDir, companyId)
  // Owner-only, created before the lock helper would create it with default permissions.
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const lock = path.join(dir, ".lock")
  let held = false
  for (let i = 0; i < 30 && !(held = await acquireLock(lock)); i++) await d.sleep(100)
  if (!held) return BUSY
  try {
    return await fn()
  } finally {
    await releaseLock(lock)
  }
}

// ---------- reading ----------

async function findAgent(d: Deps, companyId: string): Promise<Agent | CoreRefusal> {
  const agent = SAFE_ID.test(companyId) ? (await d.agents()).find((a) => a.id === companyId) : undefined
  return agent ?? refuse("unknown-company", "I can't find that company.")
}

/** `missing` carries the starter shape's text, which Keep writes as the new file. */
type FileState = { kind: "file" | "missing"; raw: string; facts: Fact[] } | { kind: "unparseable" }

const DATE = (now: Date) => now.toISOString().slice(0, 10)

/** The company file's facts, or the starter shape's when there is no file yet (so `was` is always read, never invented). */
async function readFileState(d: Deps, agent: Agent, raw: string | null): Promise<FileState | CoreRefusal> {
  if (raw !== null && raw.trim()) {
    const read = readFacts(raw)
    return read.ok ? { kind: "file", raw, facts: read.facts } : { kind: "unparseable" }
  }
  let starter: string
  try {
    starter = starterCompanyFile(agent.name, await readFile(d.starterPath, "utf-8"), DATE(d.now()))
  } catch {
    return refuse("failed", "Alacrán's own starter file is missing, so nothing was saved; reinstalling the app fixes this.")
  }
  const read = readFacts(starter)
  return read.ok ? { kind: "missing", raw: starter, facts: read.facts } : refuse("failed", "Alacrán's own starter file is broken, so nothing was saved; reinstalling the app fixes this.")
}

async function readCompanyFile(root: string): Promise<string | null> {
  try {
    return await readFile(path.join(root, COMPANY_FILE), "utf-8")
  } catch {
    return null
  }
}

const dated = (name: string) => /^(\d{4}-\d{2}-\d{2})/.exec(name)?.[1]

async function listMd(root: string, dir: string, kind: MemoryFile["kind"]): Promise<MemoryFile[]> {
  const names = await readdir(path.join(root, dir)).catch(() => [] as string[])
  return names
    .filter((n) => n.endsWith(".md") && !n.toLowerCase().startsWith("readme"))
    .sort()
    .reverse()
    .slice(0, 20)
    .map((n) => ({ path: `${dir}/${n}`, kind, ...(dated(n) ? { date: dated(n) } : {}) }))
}

/** AC2: data, not a prompt. Filesystem only, and never throws. */
export async function readMemory(companyId: string, deps?: MemoryCoreDeps): Promise<CompanyMemory> {
  const d = resolve(deps)
  try {
    const agent = await findAgent(d, companyId)
    if ("ok" in agent) return { facts: [], factsReason: agent.message, files: [] }
    const raw = await readCompanyFile(agent.rootPath)
    const read = raw === null ? null : readFacts(raw)
    const files = (
      await Promise.all([
        listMd(agent.rootPath, "docs/decisions", "decision"),
        listMd(agent.rootPath, "notes/company/sessions", "note"),
        listMd(agent.rootPath, "notes/company/digests", "note"),
      ])
    ).flat()
    if (read === null) return { facts: [], factsReason: "This company has no company file yet.", files }
    if (!read.ok) return { facts: [], factsReason: "The company file can't be read right now, so its facts are left out until it's fixed.", files }
    return { facts: read.facts.map((f) => ({ ...f, label: fieldLabel(f.field) })), files }
  } catch {
    return { facts: [], factsReason: "The company's files can't be read right now.", files: [] }
  }
}

// ---------- validation ----------

function checkValue(value: unknown): string | CoreRefusal {
  if (typeof value !== "string") return refuse("invalid", "There's nothing to save in that.")
  const v = value.trim()
  if (isUnfilled(v)) return refuse("invalid", "There's nothing to save in that.")
  if (v.length > MAX_VALUE_LENGTH) return refuse("invalid", `That's too long to save as one fact (${MAX_VALUE_LENGTH} characters at most).`)
  // Plus anything that can hide or reorder words a person can't see (tag characters, bidi overrides, zero-width spaces).
  if (CONTROL.test(v) || hidesText(v)) return refuse("invalid", "That has characters a company file can't hold, so it wasn't saved.")
  if (looksLikeCredential(v)) return refuse("credential", "That looks like a password or a key, so it won't be saved to your company file.")
  return v
}

const plain = (text: unknown, max = MAX_NOTE) =>
  typeof text === "string" ? text.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : ""

/** Only a verified `quote` may ever be shown as the person's words, so quote marks are taken out of the reason. */
const reasonText = (text: unknown) => plain(text).replace(/["“”„‟«»「」]/g, "").trim()

function sourcePath(text: unknown): string | undefined {
  const p = plain(text)
  if (!p || p.startsWith("/") || p.startsWith("-") || p.includes("\\")) return undefined
  return p.split("/").some((s) => s === "" || s === "." || s === "..") ? undefined : p
}

const same = (a: string, b: string) => (isUnfilled(a) && isUnfilled(b)) || a.trim() === b.trim()
const otherFacts = (facts: Fact[]) => facts.filter((f) => f.field.startsWith(`${OTHER_FACTS_KEY}.`)).map((f) => f.value)

// ---------- propose ----------

export type ProposeInput = {
  changes: Array<{ field: string; value: string }>
  reason?: string
  quote?: string
  source?: string
  /** The app knows the answer drew on outside text. Only ever ADDS the label; the cited source cannot remove it. */
  outside?: boolean
  origin: ProposalOrigin
  /** The chat this came from. Stored only when it is a real chat id's shape; anything else is dropped. */
  chatId?: string
}

/** AC3/AC4: refused with one plain sentence and nothing stored, or stored owner-only with `was` read from disk. */
export async function proposeFactChange(
  companyId: string,
  input: ProposeInput,
  deps?: MemoryCoreDeps
): Promise<{ ok: true; proposal: ProposalView } | CoreRefusal> {
  const d = resolve(deps)
  const agent = await findAgent(d, companyId)
  if ("ok" in agent) return agent
  if (agent.kind !== "command-set") {
    return refuse("not-command-set", "This folder isn't set up as a company, so there's no company file to save to.")
  }
  if (input?.origin !== "chat" && input?.origin !== "routine") return refuse("invalid", "That suggestion didn't say where it came from, so it wasn't saved.")
  if (!Array.isArray(input.changes) || input.changes.length === 0 || input.changes.length > MAX_CHANGES) {
    return refuse("invalid", "There's nothing to save in that.")
  }
  const values: string[] = []
  for (const change of input.changes) {
    const v = checkValue(change?.value)
    if (typeof v !== "string") return v
    values.push(v)
  }
  const reason = reasonText(input.reason)
  const quote = plain(input.quote) || undefined
  if (looksLikeCredential(reason) || (quote && looksLikeCredential(quote))) {
    return refuse("credential", "That looks like a password or a key, so it won't be saved to your company file.")
  }

  const state = await readFileState(d, agent, await readCompanyFile(agent.rootPath))
  if ("ok" in state) return state
  if (state.kind === "unparseable") {
    return refuse("unparseable", "Your company file can't be read right now, so nothing can be saved to it until it's fixed.")
  }
  const current = new Map(state.facts.map((f) => [f.field, f.value]))
  const existingOther = otherFacts(state.facts)
  const changes: ProposalChange[] = []
  for (const [i, change] of input.changes.entries()) {
    const field = typeof change.field === "string" && current.has(change.field) ? change.field : OTHER_FACTS_KEY
    if (field !== OTHER_FACTS_KEY && changes.some((c) => c.field === field)) return refuse("invalid", "That suggestion changes the same thing twice, so it wasn't saved.")
    const was = field === OTHER_FACTS_KEY ? "" : (current.get(field) ?? "")
    const unchanged = field === OTHER_FACTS_KEY ? existingOther.some((o) => same(o, values[i])) : same(was, values[i])
    if (!unchanged) changes.push({ field, was, now: values[i] })
  }
  if (changes.length === 0) return refuse("unchanged", "Your company file already says that.")

  const source = sourcePath(input.source)
  const record: ProposalRecord = {
    id: d.newId(),
    companyId,
    file: COMPANY_FILE,
    changes,
    reason,
    ...(quote ? { quote } : {}),
    ...(source ? { source } : {}),
    outside: input.outside === true || Boolean(source && OUTSIDE_TEXT_DIRS.some((p) => source.startsWith(p))),
    origin: input.origin,
    ...(typeof input.chatId === "string" && CHAT_ID.test(input.chatId) ? { chatId: input.chatId } : {}),
    createdAt: d.now().toISOString(),
    status: "pending",
  }
  const stored = await withStoreLock(d, companyId, async () => {
    const store = await loadStore(d, companyId)
    store.proposals.push(record)
    await saveStore(d, companyId, store)
    return record
  })
  return "ok" in stored ? stored : { ok: true, proposal: toView(stored) }
}

// ---------- list / count ----------

function sourceName(source?: string): string | undefined {
  if (!source) return undefined
  const stem = (source.split("/").pop() ?? source).replace(/\.[^.]+$/, "").replace(/^\d{4}-\d{2}-\d{2}-?/, "").replace(/[-_]+/g, " ").trim()
  return stem ? stem.charAt(0).toUpperCase() + stem.slice(1) : source
}

function toView(r: ProposalRecord): ProposalView {
  return {
    id: r.id,
    status: r.status,
    changes: r.changes.map((c, i) => ({
      field: c.field,
      label: fieldLabel(c.field),
      was: c.was,
      wasText: isUnfilled(c.was) ? "Not filled in yet" : c.was,
      now: r.kept?.[i] ?? c.now,
    })),
    because: r.reason,
    ...(r.quote ? { quote: r.quote } : {}),
    outside: r.outside,
    ...(r.source ? { sourceName: sourceName(r.source) } : {}),
    ...(r.origin === "routine" ? { fromRoutine: true as const } : {}),
    ...(typeof r.chatId === "string" && CHAT_ID.test(r.chatId) ? { chatId: r.chatId } : {}),
    createdAt: r.createdAt,
    ...(r.decidedAt ? { decidedAt: r.decidedAt } : {}),
    ...(r.committed !== undefined ? { committed: r.committed } : {}),
  }
}

/** One file read, no subprocess: safe on every render. Newest first. */
export async function listProposals(companyId: string, opts: { status?: ProposalStatus } = {}, deps?: MemoryCoreDeps): Promise<ProposalView[]> {
  const records = await peekStore(resolve(deps), companyId)
  return records.filter((r) => !opts.status || r.status === opts.status).reverse().map(toView)
}

export async function countPendingProposals(companyId: string, deps?: MemoryCoreDeps): Promise<number> {
  return (await peekStore(resolve(deps), companyId)).filter((r) => r.status === "pending").length
}

// ---------- keep / discard ----------

async function containedFile(root: string): Promise<{ realRoot: string; target: string; raw: string | null } | CoreRefusal> {
  const outside = refuse("unsafe", "Your company file isn't where Alacrán expects it, so nothing was saved.")
  let realRoot: string
  try {
    realRoot = await realpath(root)
  } catch {
    return refuse("failed", "This company's folder can't be found, so nothing was saved.")
  }
  const target = path.join(realRoot, COMPANY_FILE)
  try {
    if ((await realpath(target)) !== target) return outside
    return { realRoot, target, raw: await readFile(target, "utf-8") }
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "ENOENT" ? { realRoot, target, raw: null } : outside
  }
}

/**
 * AC5-AC9. Writes and commits once, or writes nothing and says why in one
 * sentence. Refusals (a)-(c) leave the proposal pending, so the person can act
 * on the reason and press Keep again.
 */
export async function keepProposal(
  companyId: string,
  id: string,
  edits?: unknown,
  deps?: MemoryCoreDeps
): Promise<{ ok: true; already: boolean; message: string } | CoreRefusal> {
  const d = resolve(deps)
  const agent = await findAgent(d, companyId)
  if ("ok" in agent) return agent
  if (agent.kind !== "command-set") return refuse("not-command-set", "This folder isn't set up as a company, so there's no company file to save to.")

  const result = await withStoreLock(d, companyId, async () => {
    const store = await loadStore(d, companyId)
    const record = store.proposals.find((p) => p.id === id)
    if (!record) return refuse("not-found", "That suggestion isn't here any more, so there's nothing to save.")
    if (record.status === "kept") return { ok: true as const, already: true, message: "Already saved." }
    if (record.status === "discarded") return refuse("not-found", "That suggestion was discarded, so there's nothing to save.")
    if (record.file !== COMPANY_FILE || record.companyId !== companyId) {
      return refuse("unsafe", "That suggestion points somewhere other than your company file, so it can't be saved.")
    }

    if (edits !== undefined && (!Array.isArray(edits) || edits.length !== record.changes.length)) {
      return refuse("invalid", "That edit didn't match the suggestion, so nothing was saved.")
    }
    // Every Keep re-checks what it would write, edited or not: a record stored under an older rule is checked by this one.
    const finals: string[] = []
    for (const [i, c] of record.changes.entries()) {
      const v = checkValue((edits as unknown[] | undefined)?.[i] ?? c.now)
      if (typeof v !== "string") return v
      finals.push(v)
    }

    const runDir = path.join(d.runDataRoot, companyId)
    let running = false
    for (let i = 0; i < 10 && !(running = await acquireRunLock(runDir)); i++) await d.sleep(100)
    if (!running) return refuse("busy", "Alacrán is working on this company right now, so press Keep again when it's done.")
    try {
      if ((await pendingClaimedPaths(runDir, ""))(COMPANY_FILE)) {
        return refuse("busy", "Another change to your company file is waiting for your OK, so approve or discard that first and then press Keep again.")
      }
      const file = await containedFile(agent.rootPath)
      if ("ok" in file) return file
      const state = await readFileState(d, agent, file.raw)
      if ("ok" in state) return state
      if (state.kind === "unparseable") {
        return refuse("unparseable", "Your company file can't be read right now, so fix it on the company profile and then press Keep again.")
      }

      const current = new Map(state.facts.map((f) => [f.field, f.value]))
      const others = otherFacts(state.facts)
      const todo: { field: string; value: string }[] = []
      for (const [i, change] of record.changes.entries()) {
        if (change.field === OTHER_FACTS_KEY) {
          if (!others.some((o) => same(o, finals[i]))) todo.push({ field: OTHER_FACTS_KEY, value: finals[i] })
          continue
        }
        const now = current.get(change.field)
        if (now !== undefined && same(now, finals[i])) continue
        if (now === undefined || !same(now, change.was)) {
          return refuse("changed", "Your company file has changed since this was suggested, so discard this and ask again.")
        }
        todo.push({ field: change.field, value: finals[i] })
      }

      const decided = { decidedAt: d.now().toISOString(), kept: finals }
      if (todo.length === 0) {
        Object.assign(record, { status: "kept", ...decided })
        await saveStore(d, companyId, store)
        return { ok: true as const, already: true, message: "Already saved." }
      }

      const applied = applyFactChanges(state.raw, todo, `${record.origin}, ${DATE(d.now())}`)
      if (!applied.ok) {
        return refuse("unsafe", "That line of your company file is in a shape Alacrán can't change safely, so change it on the company profile instead.")
      }

      const dir = path.dirname(file.target)
      if (state.kind === "missing") {
        // The nearest existing ancestor must be a real folder inside the company BEFORE mkdir -p creates anything through it.
        let ancestor = dir
        while (!(await lstat(ancestor).then(() => true, () => false))) ancestor = path.dirname(ancestor)
        if ((await realpath(ancestor).catch(() => null)) !== ancestor) {
          return refuse("unsafe", "Your company file isn't where Alacrán expects it, so nothing was saved.")
        }
        await mkdir(dir, { recursive: true })
        if ((await realpath(dir)) !== path.join(file.realRoot, path.dirname(COMPANY_FILE))) {
          return refuse("unsafe", "Your company file isn't where Alacrán expects it, so nothing was saved.")
        }
      }
      const tmp = path.join(dir, `.company.yaml.${d.newId()}.tmp`)
      await writeFile(tmp, applied.text, { encoding: "utf-8", flag: "wx" })
      if (state.kind === "file") await chmod(tmp, (await stat(file.target)).mode & 0o777)
      await rename(tmp, file.target)

      // A failed commit is not a failed save: the file is right on disk, which is what every reader uses
      // (the saveCompanyOntologyImpl precedent). It is recorded, not hidden.
      let committed = true
      try {
        await commitFile(agent.rootPath, COMPANY_FILE, `Save to company file: ${todo.map((t) => fieldLabel(t.field)).join(", ")}`, d.execFile)
      } catch {
        committed = false
      }
      Object.assign(record, { status: "kept", ...decided, committed })
      await saveStore(d, companyId, store)
      return { ok: true as const, already: false, message: "Saved to your company file." }
    } finally {
      await releaseRunLock(runDir).catch(() => {})
    }
  })
  return result
}

/** AC8: only the store changes. Takes only the store lock, so a long command run never blocks it. */
export async function discardProposal(companyId: string, id: string, deps?: MemoryCoreDeps): Promise<{ ok: true; message: string } | CoreRefusal> {
  const d = resolve(deps)
  if (!SAFE_ID.test(companyId)) return refuse("unknown-company", "I can't find that company.")
  return withStoreLock(d, companyId, async () => {
    const store = await loadStore(d, companyId)
    const record = store.proposals.find((p) => p.id === id)
    if (!record) return refuse("not-found", "That suggestion isn't here any more.")
    if (record.status === "kept") return refuse("invalid", "That was already saved to your company file, so it can't be discarded here.")
    if (record.status === "discarded") return { ok: true as const, message: "Discarded." }
    Object.assign(record, { status: "discarded", decidedAt: d.now().toISOString() })
    await saveStore(d, companyId, store)
    return { ok: true as const, message: "Discarded." }
  })
}
