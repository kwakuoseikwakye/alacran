import { isMap, isScalar, isSeq, parseDocument, Scalar, type Document } from "yaml"
import { buildCompanyOntology } from "@/lib/build-company-ontology"
import { METADATA_KEYS } from "@/lib/os/memory-health/checks"

/**
 * Pure functions over a company file's text. Nothing here touches the disk, so
 * the browser, the chat and a test can all use the same reader.
 */
export const COMPANY_FILE = "definitions/ontology/company.yaml"

/**
 * Where a stated fact goes when it matches no field of the file (AC9). A
 * top-level list, so each kept fact is one line a person can read, and a
 * proposal never lands in an unrelated field just because it was the nearest.
 */
export const OTHER_FACTS_KEY = "other_facts"

export type Fact = { field: string; value: string }
export type ReadFactsResult = { ok: true; facts: Fact[] } | { ok: false }
/** `field === OTHER_FACTS_KEY` appends a new item to that list. */
export type FactChange = { field: string; value: string }
export type ApplyResult = { ok: true; text: string } | { ok: false; reason: "unparseable" | "unsafe" }

// Real keys are words; `::: bad` is valid YAML (a key "::") and is not a field.
const KEY = /^[A-Za-z_][\w-]*$/

type ScalarAt = { field: string; node: Scalar }

function scalarsOf(doc: Document): ScalarAt[] {
  const out: ScalarAt[] = []
  const walk = (node: unknown, prefix: string) => {
    if (isMap(node)) {
      for (const pair of node.items) {
        if (!isScalar(pair.key)) continue
        const key = String(pair.key.value)
        if (!KEY.test(key) || (!prefix && METADATA_KEYS.has(key))) continue
        walk(pair.value, prefix ? `${prefix}.${key}` : key)
      }
    } else if (isSeq(node)) {
      node.items.forEach((item, i) => walk(item, `${prefix}.${i}`))
    } else if (isScalar(node)) {
      out.push({ field: prefix, node })
    }
  }
  walk(doc.contents, "")
  return out
}

const valueOf = (node: Scalar): string => (node.value === null || node.value === undefined ? "" : String(node.value))

function parseMap(raw: string): Document | null {
  const doc = parseDocument(raw)
  return doc.errors.length === 0 && isMap(doc.contents) ? doc : null
}

/** Every scalar in the file with its field path (`customer.segments.0.name`) and its full, unclipped value. */
export function readFacts(raw: string): ReadFactsResult {
  const doc = parseMap(raw)
  if (!doc) return { ok: false }
  return { ok: true, facts: scalarsOf(doc).map(({ field, node }) => ({ field, value: valueOf(node) })) }
}

const lineStart = (raw: string, at: number) => raw.lastIndexOf("\n", at - 1) + 1
/** End of the line's content: before `\r\n`, `\n`, or the end of the text. */
function contentEnd(raw: string, at: number): number {
  const nl = raw.indexOf("\n", at)
  if (nl === -1) return raw.length
  return raw[nl - 1] === "\r" ? nl - 1 : nl
}

/**
 * A YAML double-quoted scalar is a superset of JSON, so this stores `:`, `#`,
 * quotes and a leading `-` literally and the value can never become YAML syntax.
 */
const line = (value: string, tag: string) => `${JSON.stringify(value)} # source: ${tag}`

/**
 * Change exactly the target values, by editing their byte ranges — never by
 * re-serialising the document, which re-folds every line over 80 characters
 * and normalises formatting the person never asked to change.
 *
 * A target must be a single-line scalar with only whitespace or a comment
 * after it. Anything else (a block scalar, a flow collection, a value spread
 * over lines) is refused as unsafe rather than guessed at. The result is
 * re-parsed and every fact compared with what was intended; any other
 * difference refuses the whole edit, so a bug here can never write a file that
 * says something nobody approved.
 */
export function applyFactChanges(raw: string, changes: FactChange[], tag: string): ApplyResult {
  const doc = parseMap(raw)
  if (!doc) return { ok: false, reason: "unparseable" }
  const scalars = new Map(scalarsOf(doc).map((s) => [s.field, s.node]))
  const eol = raw.includes("\r\n") ? "\r\n" : "\n"
  const edits: { start: number; end: number; text: string }[] = []
  const expected = new Map([...scalars].map(([field, node]) => [field, valueOf(node)]))

  for (const change of changes.filter((c) => c.field !== OTHER_FACTS_KEY)) {
    const node = scalars.get(change.field)
    const range = node?.range
    if (!node || !range || node.type === Scalar.BLOCK_LITERAL || node.type === Scalar.BLOCK_FOLDED) return { ok: false, reason: "unsafe" }
    const [start, valueEnd] = range
    if (raw.slice(start, valueEnd).includes("\n")) return { ok: false, reason: "unsafe" }
    const end = contentEnd(raw, valueEnd)
    if (!/^[ \t]*(#.*)?$/.test(raw.slice(valueEnd, end))) return { ok: false, reason: "unsafe" }
    // `key:` with no value reports its range right after the colon; `key:"x"` is not YAML.
    const space = start > 0 && !/[ \t]/.test(raw[start - 1]) ? " " : ""
    edits.push({ start, end, text: `${space}${line(change.value, tag)}` })
    expected.set(change.field, change.value)
  }

  const appends = changes.filter((c) => c.field === OTHER_FACTS_KEY).map((c) => c.value)
  if (appends.length > 0) {
    const pair = isMap(doc.contents) ? doc.contents.items.find((p) => isScalar(p.key) && p.key.value === OTHER_FACTS_KEY) : undefined
    let next = 0
    if (pair) {
      const list = pair.value
      if (!isSeq(list) || list.flow || list.items.length === 0 || !list.items.every(isScalar)) return { ok: false, reason: "unsafe" }
      const last = list.items[list.items.length - 1] as Scalar
      if (!last.range) return { ok: false, reason: "unsafe" }
      const prefix = raw.slice(lineStart(raw, last.range[0]), last.range[0])
      if (!/^[ \t]*-[ \t]+$/.test(prefix)) return { ok: false, reason: "unsafe" }
      const nl = raw.indexOf("\n", last.range[1])
      const at = nl === -1 ? raw.length : nl + 1
      const lines = appends.map((v) => `${prefix}${line(v, tag)}`)
      edits.push({ start: at, end: at, text: nl === -1 ? `${eol}${lines.join(eol)}` : `${lines.join(eol)}${eol}` })
      next = list.items.length
    } else {
      const lead = raw.length > 0 && !raw.endsWith("\n") ? eol : ""
      const items = appends.map((v) => `  - ${line(v, tag)}`).join(eol)
      edits.push({ start: raw.length, end: raw.length, text: `${lead}${OTHER_FACTS_KEY}:${eol}${items}${eol}` })
    }
    appends.forEach((v, i) => expected.set(`${OTHER_FACTS_KEY}.${next + i}`, v))
  }

  let text = raw
  for (const edit of [...edits].sort((a, b) => b.start - a.start)) text = text.slice(0, edit.start) + edit.text + text.slice(edit.end)

  const after = readFacts(text)
  if (!after.ok || after.facts.length !== expected.size) return { ok: false, reason: "unsafe" }
  for (const { field, value } of after.facts) if (expected.get(field) !== value) return { ok: false, reason: "unsafe" }
  return { ok: true, text }
}

const TODO = "<<TODO>>"

/**
 * The file a company gets when a fact is kept before it has one (AC9): the
 * setup wizard's own shape, with the company's name and nothing else filled.
 * Built through the wizard's builder so the two can never disagree on shape.
 */
export function starterCompanyFile(name: string, starterRaw: string, today: string): string {
  return buildCompanyOntology(
    name,
    {
      domain: TODO,
      stakeholders: [{ role: TODO, position: TODO }],
      valueFlow: { input: TODO, transform: TODO, output: TODO },
      bottleneck: TODO,
    },
    starterRaw,
    today
  )
}

const LABELS: Record<string, string> = {
  "company_summary.name": "Business name",
  "company_summary.domain": "What the business does",
  "company_summary.employee_count": "How many people work there",
  "company_summary.primary_bottleneck": "What's holding the business back",
  "value_flow.input": "What comes in",
  "value_flow.transform": "What the business does with it",
  "value_flow.output": "What customers get",
  [OTHER_FACTS_KEY]: "Other things to know about the business",
}

const WORDS: Record<string, string> = {
  company_summary: "Business",
  customer: "Customers",
  segments: "group",
  acquisition: "how they find you",
  org: "Team",
  roles: "role",
  decisions: "decision",
  product: "Product",
  offerings: "offer",
  value_flow: "step",
  stakeholders: "person",
}

/** "What the business does", or a plain fallback such as "Customers · group 1 · job to be done". */
export function fieldLabel(field: string): string {
  if (LABELS[field]) return LABELS[field]
  if (field.startsWith(`${OTHER_FACTS_KEY}.`)) return LABELS[OTHER_FACTS_KEY]
  const parts: string[] = []
  for (const seg of field.split(".")) {
    if (/^\d+$/.test(seg) && parts.length > 0) parts[parts.length - 1] += ` ${Number(seg) + 1}`
    else parts.push(WORDS[seg] ?? seg.replace(/[_-]+/g, " "))
  }
  const text = parts.join(" · ")
  return text.charAt(0).toUpperCase() + text.slice(1)
}
