/**
 * Strips noisy CLI diagnostics, banners, stdin prompts, and session logs from
 * executor stderr, returning only the actual human-actionable error message.
 */
export function cleanAssistantStderr(raw: string): string {
  if (!raw) return ""
  const lines = raw.split("\n")
  let inUserEcho = false
  const meaningful = lines.filter((line) => {
    const trimmed = line.trim()
    if (!trimmed) return false
    if (/^reading additional input from stdin/i.test(trimmed)) return false
    if (/^warning: no stdin data received/i.test(trimmed)) return false
    if (/^openai codex/i.test(trimmed)) return false
    if (/^-{3,}$/.test(trimmed)) return false
    if (
      /^(workdir|model|provider|approval|sandbox|reasoning effort|reasoning summaries|session id):/i.test(
        trimmed
      )
    ) {
      return false
    }
    if (/^tokens used/i.test(trimmed)) return false
    if (/^\d{1,3}(,\d{3})*$/.test(trimmed)) return false
    if (/^hook:\s+\w+/i.test(trimmed)) return false
    if (/ERROR\s+codex_models_manager/i.test(trimmed)) return false
    if (/^user$/i.test(trimmed)) {
      inUserEcho = true
      return false
    }
    if (/^(codex|assistant)$/i.test(trimmed)) {
      inUserEcho = false
      return false
    }
    if (inUserEcho && !trimmed.toLowerCase().startsWith("error")) {
      return false
    }
    return true
  })
  return meaningful.join("\n").trim()
}

/**
 * Turns a failed assistant run into a sentence a non-technical user can act
 * on. The raw text ("spawn claude ENOENT", "Process exited with code 1") is
 * what every failure used to show; only the four failures people actually hit
 * are recognised, and anything else passes through unchanged rather than
 * being guessed at.
 */
export function explainAssistantFailure(message: string, executorLabel: string): string {
  if (NOT_INSTALLED.test(message)) {
    return `${executorLabel} isn't installed on this computer yet. Install it from Connected tools, then ask again.`
  }
  if (SIGNED_OUT.test(message)) {
    return `${executorLabel} needs you to sign in. Open Connected tools and press Sign in, then ask again.`
  }
  if (OUT_OF_USAGE.test(message)) {
    return `${executorLabel} has reached its usage limit for now. Try again later, or check your plan.`
  }
  if (OFFLINE.test(message)) {
    return `${executorLabel} couldn't connect. Check your internet connection and try again.`
  }
  if (EXITED.test(message.trim())) {
    return `${executorLabel} stopped before answering. Try again in a moment.`
  }
  return message
}

// One set of patterns for the sentence above and the chat's failure kind below.
const NOT_INSTALLED = /\bENOENT\b|command not found/i
const SIGNED_OUT = /not logged in|please run \/login|invalid api key|unauthori[sz]ed|\b401\b|login required/i
const OUT_OF_USAGE = /usage limit|session limit|rate limit|\b429\b|quota/i
const OFFLINE = /ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|getaddrinfo|network (error|is unreachable)/i
const EXITED = /^Process exited with code \d+$/
// Claude Code couldn't run at the chat's Auto level: an old CLI rejecting `--permission-mode auto`, a silent fall back
// to another mode (claude-driver's AUTO_UNAVAILABLE), or 2.1.346's "too many classifier denials in headless mode".
const AUTO_MODE = /--permission-mode|auto mode|classifier denials/i
// Claude's own wording ("5-hour limit reached ∙ resets 3pm"); the chat only.
const LIMIT_REACHED = /\blimit reached\b/i

/**
 * What went wrong with a chat answer, as one of the kinds the chat has a
 * button for. Isomorphic: the chat renders these in the browser.
 */
export type FailureKind = "not-installed" | "signed-out" | "out-of-usage" | "stopped" | "timed-out" | "unsupported" | "other"
export type ClassifiedFailure = {
  kind: FailureKind
  /** The one plain sentence shown. Never raw CLI output, a status code or a stack trace. */
  message: string
  /** The raw error, shown only under Show details. */
  detail?: string
  /** ISO time the AI's own output said its allowance comes back. Never guessed. */
  resetAt?: string
  resetLabel?: string
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
const EIGHT_DAYS = 8 * 86_400_000

/**
 * The reset time, only from forms the AI really prints: `limit reached|<epoch>`,
 * an ISO timestamp, or `resets [at] 3pm` / `3:00 pm` / `15:00` (the next time
 * that clock time comes round). Anything in the past or more than eight days
 * out is dropped. A bare "resets 3" is ambiguous and also dropped.
 */
export function parseResetTime(raw: string, now: Date): Date | null {
  const found: Date[] = []
  const epoch = /limit reached\|(\d{10})\b/i.exec(raw)
  if (epoch) found.push(new Date(Number(epoch[1]) * 1000))
  const iso = /\b(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)/.exec(raw)
  if (iso) found.push(new Date(iso[1]))
  const clock = /\bresets?\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*([ap]\.?m\.?)?(?![\w:])/i.exec(raw)
  if (clock && (clock[2] !== undefined || clock[3] !== undefined)) {
    let hour = Number(clock[1])
    const minute = Number(clock[2] ?? 0)
    const half = clock[3]?.toLowerCase().replace(/\./g, "")
    const valid = half ? hour >= 1 && hour <= 12 : hour <= 23
    if (valid && minute <= 59) {
      if (half) hour = (hour % 12) + (half === "pm" ? 12 : 0)
      const at = new Date(now)
      at.setHours(hour, minute, 0, 0)
      if (at.getTime() <= now.getTime()) at.setDate(at.getDate() + 1)
      found.push(at)
    }
  }
  return found.find((d) => !Number.isNaN(d.getTime()) && d.getTime() > now.getTime() && d.getTime() - now.getTime() <= EIGHT_DAYS) ?? null
}

const clockLabel = (d: Date) => `${d.getHours() % 12 || 12}:${String(d.getMinutes()).padStart(2, "0")} ${d.getHours() < 12 ? "am" : "pm"}`

/** "3:00 pm", "3:00 pm tomorrow" or "3:00 pm on 12 Nov", in this computer's own time. */
export function resetLabel(at: Date, now: Date): string {
  const tomorrow = new Date(now)
  tomorrow.setDate(now.getDate() + 1)
  if (at.toDateString() === now.toDateString()) return clockLabel(at)
  if (at.toDateString() === tomorrow.toDateString()) return `${clockLabel(at)} tomorrow`
  return `${clockLabel(at)} on ${at.getDate()} ${MONTHS[at.getMonth()]}`
}

/** The approved mockup wording, one sentence per kind, naming the company's actual AI. */
export function chatFailure(kind: FailureKind, label: string, extra: { detail?: string; resetAt?: Date; now?: Date } = {}): ClassifiedFailure {
  const detail = extra.detail?.trim() ? { detail: extra.detail.trim() } : {}
  switch (kind) {
    case "out-of-usage": {
      if (extra.resetAt && extra.now) {
        const when = resetLabel(extra.resetAt, extra.now)
        return {
          kind,
          message: `You've used this session's ${label} allowance. It resets at ${when}. Your message is kept, and I'll send it then if you like.`,
          resetAt: extra.resetAt.toISOString(),
          resetLabel: when,
          ...detail,
        }
      }
      return { kind, message: `You've used this session's ${label} allowance. Your message is kept.`, ...detail }
    }
    case "signed-out":
      return { kind, message: `${label} isn't signed in on this computer any more, so I can't think right now. Nothing you've saved is affected.`, ...detail }
    case "not-installed":
      return { kind, message: `${label} isn't installed on this computer yet, so I can't think right now. Your message is still here.`, ...detail }
    case "stopped":
      return { kind, message: `That didn't go through. ${label} stopped before it finished. Your message is still here.`, ...detail }
    case "timed-out":
      return { kind, message: `That didn't go through. ${label} took too long, so I stopped it. Your message is still here.`, ...detail }
    case "unsupported":
      return { kind, message: `${label} can't answer in the chat yet. Your message is still here.`, ...detail }
    default:
      return { kind: "other", message: `That didn't go through. ${label} ran into a problem. Your message is still here.`, ...detail }
  }
}

/** A failed chat run's output, as a kind with its sentence; the raw text goes only to `detail`. */
export function classifyAssistantFailure(raw: string, label: string, now: Date, opts: { atAuto?: boolean } = {}): ClassifiedFailure {
  const text = cleanAssistantStderr(raw) || raw.trim()
  if (NOT_INSTALLED.test(text)) return chatFailure("not-installed", label, { detail: text })
  if (SIGNED_OUT.test(text)) return chatFailure("signed-out", label, { detail: text })
  // Only a turn that ran at Auto: at Ask the same words in some other error would name the wrong fix.
  if (opts.atAuto && AUTO_MODE.test(text)) return { kind: "other", message: `${label} couldn't work at Auto here, so it stopped. Switch to Ask to approve each step yourself.`, detail: text }
  if (OUT_OF_USAGE.test(text) || LIMIT_REACHED.test(text)) {
    return chatFailure("out-of-usage", label, { detail: text, resetAt: parseResetTime(text, now) ?? undefined, now })
  }
  if (!text || EXITED.test(text)) return chatFailure("stopped", label, { detail: text })
  return chatFailure("other", label, { detail: text })
}
