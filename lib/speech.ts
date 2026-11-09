/**
 * Speech OUT: the system voices and how one is picked (v147's ranking).
 * Speech-to-text is not here — browser recognition sends audio to Google, so
 * dictation goes through the Mac shell's on-device helper instead.
 *
 * A plain module rather than an export from a `"use client"` component, per
 * v51's finding: a Server Component importing a non-component value from a
 * client file silently gets `undefined`.
 */

export function cancelSpeech(): void {
  if (typeof window === "undefined") return
  try {
    window.speechSynthesis?.cancel()
  } catch {
    /* ignore */
  }
}

/**
 * The installed voices.
 *
 * **`getVoices()` returns an empty array until the engine has populated it**,
 * and the engine populates it asynchronously after the page loads. That single
 * fact is why the assistant's voice used to change between answers: the first
 * reply of a session picked from an empty list and got whatever the browser
 * considered default, and every later reply picked from a full one. Anything
 * choosing a voice must therefore cope with "not yet" rather than treating the
 * first answer as the truth — see `subscribeToVoices`.
 */
export function getSpeechVoices(): SpeechSynthesisVoice[] {
  if (typeof window === "undefined" || !window.speechSynthesis) return []
  try {
    return localVoices(window.speechSynthesis.getVoices() ?? [])
  } catch {
    return []
  }
}

/**
 * Only voices this machine speaks itself. Chrome's "Google US English" and
 * Edge's "Microsoft … Online" report `localService: false`: speaking with one
 * sends the reply text to that vendor, and read-aloud promises this Mac's own
 * voice. Undefined (some engines omit it) counts as local.
 */
export function localVoices(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice[] {
  return voices.filter((voice) => voice.localService !== false)
}

/**
 * Calls back when the voice list becomes available, and again if it changes.
 *
 * Fires immediately when voices are already loaded, because `voiceschanged`
 * has usually already been and gone by the time a component mounts — waiting
 * only for the event means a picker that stays empty forever on a warm page.
 */
export function subscribeToVoices(onChange: (voices: SpeechSynthesisVoice[]) => void): () => void {
  if (typeof window === "undefined" || !window.speechSynthesis) return () => {}
  const emit = () => onChange(getSpeechVoices())
  try {
    emit()
    // Some embedded WebKit/Chromium speech implementations expose
    // getVoices() but not EventTarget methods. Preferences must still render
    // in that environment; a voice picker that cannot refresh is a degraded
    // control, not a reason to crash the whole settings page.
    if (typeof window.speechSynthesis.addEventListener !== "function") return () => {}
    window.speechSynthesis.addEventListener("voiceschanged", emit)
    return () => {
      try {
        window.speechSynthesis.removeEventListener?.("voiceschanged", emit)
      } catch {
        /* engine disappeared during page teardown */
      }
    }
  } catch {
    return () => {}
  }
}

/** Voices that can actually read the given BCP-47 tag, matched on the language
 *  subtag so an `en-GB` voice still qualifies for `en-US`. Sorted by name so
 *  the list — and any fallback taken from it — is identical every time. */
export function voicesForLanguage(voices: SpeechSynthesisVoice[], language: string): SpeechSynthesisVoice[] {
  const base = language.slice(0, 2).toLowerCase()
  return voices
    .filter((voice) => voice.lang.replace("_", "-").toLowerCase().startsWith(base))
    .sort((a, b) => a.name.localeCompare(b.name))
}

/**
 * macOS's gimmick voices — sound effects and comedy turns, not readers.
 *
 * **This list is the fix for a real report of "the voices are really bad".**
 * Every one of these reports `lang: "en-US"` exactly like Samantha does, and
 * the engine exposes no quality field to tell them apart, so a picker sorted
 * by name put **Albert** — a deliberately croaky joke voice — first among 28
 * en-US voices and offered it as the default. It was chosen, saved, and read
 * every answer aloud. Nothing about that was detectable from the API.
 *
 * Deprioritised, NOT filtered out: they stay pickable for anyone who wants
 * Zarvox on purpose, and on a machine whose only English voice is a novelty
 * one, speaking in it still beats silence.
 *
 * Best-effort by design. Apple localises some of these names, so on a
 * non-English system a few will slip through — which is why the ranking below
 * does not lean on this list alone.
 */
export const NOVELTY_VOICES: ReadonlySet<string> = new Set([
  "Albert", "Bad News", "Bahh", "Bells", "Boing", "Bubbles", "Cellos",
  "Deranged", "Good News", "Hysterical", "Jester", "Organ", "Pipe Organ",
  "Princess", "Superstar", "Trinoids", "Whisper", "Wobble", "Zarvox",
])

/** Real speech, but the 1990s MacinTalk generation of it — intelligible and
 *  robotic. Above the novelty voices, below anything modern. */
const LEGACY_VOICES: ReadonlySet<string> = new Set([
  "Agnes", "Bruce", "Fred", "Junior", "Kathy", "Ralph", "Vicki", "Victoria",
])

export function isNoveltyVoice(voice: SpeechSynthesisVoice): boolean {
  return NOVELTY_VOICES.has(voice.name.trim())
}

/**
 * How good a voice is likely to be, since no engine will tell us.
 *
 * Reads the name, because that is the only quality signal exposed anywhere in
 * the API: Apple's downloadable neural voices are the same names suffixed
 * `(Enhanced)`/`(Premium)`, and Chrome's network voices are prefixed with
 * their vendor. Higher wins.
 */
function voiceScore(voice: SpeechSynthesisVoice, language: string): number {
  const name = voice.name.trim()
  let score = 0
  // Apple's downloadable neural voices — the best thing available offline, and
  // free. Absent until the user installs one, which is what the setup form now
  // points them at.
  if (/\((?:enhanced|premium)\)/i.test(name)) score += 40
  // Vendor engines that run locally ("Microsoft Aria (Natural)" on Windows).
  // The network ones never get here: `localVoices` drops them first.
  else if (/^(?:google|microsoft)\b/i.test(name) || /\bnatural\b/i.test(name)) score += 20
  // The engine's own default is the platform's opinion of its best general
  // voice, and on macOS it is Samantha rather than anything on either list.
  if (voice.default) score += 8
  if (voice.lang.replace("_", "-").toLowerCase() === language.toLowerCase()) score += 4
  if (NOVELTY_VOICES.has(name)) score -= 1000
  else if (LEGACY_VOICES.has(name)) score -= 10
  return score
}

/**
 * The one place a voice is chosen, used by the assistant and by the settings
 * preview so the two can never disagree about what "your voice" means.
 *
 * **Every branch is deterministic.** An earlier version ended at `matches[0]`
 * on the raw `getVoices()` order, which no engine promises to keep stable, so
 * the fallback could differ run to run on the same machine. Ordering is
 * imposed here instead — by quality first, then by name, never by the order
 * the engine happened to report.
 */
/**
 * Best first, for a picker — same scoring the automatic choice uses, so the
 * top of the list and the automatic pick can never disagree.
 *
 * Sorted from the already-name-sorted `voicesForLanguage` and `sort` is
 * stable, so equal-quality voices stay alphabetical.
 */
export function sortVoicesByQuality(
  voices: SpeechSynthesisVoice[],
  language: string
): SpeechSynthesisVoice[] {
  return [...voices].sort((a, b) => voiceScore(b, language) - voiceScore(a, language))
}

export function pickVoice(
  voices: SpeechSynthesisVoice[],
  voiceURI: string | undefined,
  language: string
): SpeechSynthesisVoice | undefined {
  // An explicit choice wins outright, in any language: someone who picked a
  // voice meant it, and silently overriding it when the reply language moves
  // is how a setting stops being believed.
  //
  // **The one exception is a novelty voice, and it is a repair rather than an
  // override.** The picker used to offer Albert as its pre-selected default,
  // so a saved gimmick voice is at least as likely to be a form nobody
  // changed as a preference — and the report that prompted this had exactly
  // that value on disk. Fixing only the ranking would leave every existing
  // install still reading answers in a joke voice, which is v91's rule: a
  // fixed template does not fix the copies already made. Re-picking one here
  // heals them with no visit to Settings. Choosing one deliberately still
  // works — it survives, because the picker no longer hands it out by default.
  // Never a network voice, chosen or automatic: a saved one counts as unset.
  voices = localVoices(voices)
  if (voiceURI) {
    const chosen = voices.find((voice) => voice.voiceURI === voiceURI)
    if (chosen && !isNoveltyVoice(chosen)) return chosen
  }
  const matches = voicesForLanguage(voices, language)
  if (matches.length === 0) return undefined
  // `voicesForLanguage` already sorted by name, and sort is stable — so equal
  // scores keep that order and the result is identical on every run.
  return sortVoicesByQuality(matches, language)[0]
}
