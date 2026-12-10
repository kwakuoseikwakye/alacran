import { readFile, writeFile, mkdir, chmod } from "node:fs/promises"
import path from "node:path"
import { dataPath } from "../data-dir"
import { normalizePersona, type AssistantPersona } from "../assistant/persona"

/**
 * How replies are read aloud on this machine, and the persona the assistant
 * uses. Machine-wide (`voice.json`), not per company, and the company's
 * assistant follows it: there is no per-assistant override.
 *
 * **The ElevenLabs key is written to disk, and that is a real departure worth
 * naming.** README.md says "Alacrán never holds a credential of its own" — that
 * line is about the app having no account of its own, and it still doesn't.
 * This is the USER's key, pasted by them, stored under their own data directory
 * with owner-only permissions, read only server-side, and never returned to the
 * page (see `VoiceSettingsView`).
 */

export type Speaker = "system" | "elevenlabs"

export type VoiceSettings = {
  /** Off unless turned on: reading aloud is opt-in. */
  readAloud: boolean
  /** Falls back to "system" whenever no ElevenLabs key is stored. */
  speaker: Speaker
  elevenlabsKey?: string
  elevenlabsVoiceId?: string
  /**
   * Absent until the user has been through first-run setup. `voiceURI` inside
   * it is the system-voice choice.
   */
  persona?: AssistantPersona
}

const DEFAULT_SETTINGS: VoiceSettings = { readAloud: false, speaker: "system" }

/** ElevenLabs voice ids are short alphanumerics; anything else never reaches a URL. */
const VOICE_ID = /^[A-Za-z0-9]{1,64}$/
/** A key is one printable token. Length-capped so a paste of a whole page is refused, not stored. */
const KEY = /^[\x21-\x7e]{8,256}$/

export function voiceSettingsPath(): string {
  return dataPath("voice.json")
}

/**
 * Reads both the current shape and the pre-1.0 one. The old file named a
 * provider (`providerId`) and one `apiKey` for it: an ElevenLabs key is carried
 * over, a Deepgram key and every assistant-era field (`assistantExecutorId`,
 * the convai `elevenlabs` agent, `autoDispatchCompanies`) are not — and since
 * every writer writes this normalized object, they are gone from disk on the
 * next save.
 */
export async function readVoiceSettingsImpl(filePath: string = voiceSettingsPath()): Promise<VoiceSettings> {
  let raw: string
  try {
    raw = await readFile(filePath, "utf-8")
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
  try {
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== "object" || parsed === null) return { ...DEFAULT_SETTINGS }
    const p = parsed as Record<string, unknown>
    // Same check as on write: a hand-edited or migrated key that fails it is treated as absent,
    // so nothing malformed ever reaches an HTTP header.
    const validKey = (v: unknown) => (typeof v === "string" && KEY.test(v) ? v : undefined)
    const key = validKey(p.elevenlabsKey) ?? (p.providerId === "elevenlabs" ? validKey(p.apiKey) : undefined)
    const settings: VoiceSettings = {
      readAloud: p.readAloud === true,
      speaker: p.speaker === "elevenlabs" && key ? "elevenlabs" : "system",
    }
    if (key) settings.elevenlabsKey = key
    if (typeof p.elevenlabsVoiceId === "string" && VOICE_ID.test(p.elevenlabsVoiceId)) {
      settings.elevenlabsVoiceId = p.elevenlabsVoiceId
    }
    const persona = normalizePersona(p.persona)
    if (persona) settings.persona = persona
    return settings
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
}

/**
 * One writer for the whole file, because it holds independent things. Saving
 * the voice must not drop the persona and saving the persona must not drop the
 * key — the failure only shows up on the *second* save, which is exactly the
 * kind nobody notices in a live pass.
 */
async function writeSettings(settings: VoiceSettings, filePath: string): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true })
  // 0600 BEFORE the content lands, so the key is never briefly world-readable.
  // writeFile's mode is only honoured when it creates the file, hence the
  // explicit chmod after for the overwrite case.
  await writeFile(filePath, `${JSON.stringify(settings, null, 2)}\n`, { encoding: "utf-8", mode: 0o600 })
  await chmod(filePath, 0o600).catch(() => {})
}

type Saved = { ok: true } | { ok: false; message: string }

export async function saveReadAloudImpl(on: boolean, filePath: string = voiceSettingsPath()): Promise<Saved> {
  const current = await readVoiceSettingsImpl(filePath)
  await writeSettings({ ...current, readAloud: on === true }, filePath)
  return { ok: true }
}

/**
 * `key`/`voiceId` undefined LEAVE what is stored alone, so the form can switch
 * speaker without re-sending a key it never sees. An empty `voiceId` clears it
 * (back to ElevenLabs' default voice); clearing the key is
 * `removeElevenLabsKeyImpl`, a separate button.
 */
export async function saveSpeakerImpl(
  speaker: string,
  key?: string,
  voiceId?: string,
  filePath: string = voiceSettingsPath()
): Promise<Saved> {
  if (speaker !== "system" && speaker !== "elevenlabs") return { ok: false, message: "Unknown voice." }
  const current = await readVoiceSettingsImpl(filePath)
  const typedKey = typeof key === "string" ? key.trim() : ""
  if (typedKey && !KEY.test(typedKey)) return { ok: false, message: "That doesn't look like an ElevenLabs key." }
  const elevenlabsKey = typedKey || current.elevenlabsKey
  if (speaker === "elevenlabs" && !elevenlabsKey) {
    return { ok: false, message: "Paste your ElevenLabs key first." }
  }
  const typedVoice = typeof voiceId === "string" ? voiceId.trim() : undefined
  if (typedVoice && !VOICE_ID.test(typedVoice)) {
    return { ok: false, message: "A voice id is letters and numbers only." }
  }
  const elevenlabsVoiceId = typedVoice === undefined ? current.elevenlabsVoiceId : typedVoice || undefined

  const next: VoiceSettings = { readAloud: current.readAloud, speaker: speaker as Speaker }
  if (elevenlabsKey) next.elevenlabsKey = elevenlabsKey
  if (elevenlabsVoiceId) next.elevenlabsVoiceId = elevenlabsVoiceId
  if (current.persona) next.persona = current.persona
  await writeSettings(next, filePath)
  return { ok: true }
}

/** Forgets the key and goes back to this Mac's voice, which needs none. */
export async function removeElevenLabsKeyImpl(filePath: string = voiceSettingsPath()): Promise<Saved> {
  const { elevenlabsKey: _gone, ...rest } = await readVoiceSettingsImpl(filePath)
  await writeSettings({ ...rest, speaker: "system" }, filePath)
  return { ok: true }
}

/**
 * First-run setup, and every later edit of it, write through here.
 *
 * Refuses a persona with no name at all rather than storing an empty one:
 * absence is what makes the setup card appear, so saving a blank form would
 * dismiss setup forever and leave the assistant nameless.
 */
export async function saveAssistantPersonaImpl(
  next: unknown,
  filePath: string = voiceSettingsPath()
): Promise<{ ok: true; persona: AssistantPersona } | { ok: false; message: string }> {
  const persona = normalizePersona(next)
  if (!persona) {
    return { ok: false, message: "Tell me at least one of the two names before we start." }
  }
  const current = await readVoiceSettingsImpl(filePath)
  // The voice is chosen under Preferences › Voice, not in the names form, so a
  // save that does not mention it keeps the stored one.
  const sentVoice = typeof (next as { voiceURI?: unknown }).voiceURI === "string"
  if (!sentVoice) persona.voiceURI = current.persona?.voiceURI ?? ""
  await writeSettings({ ...current, persona }, filePath)
  return { ok: true, persona }
}

/**
 * The system-voice choice, which lives in `persona.voiceURI` — saved through
 * the persona path so there is one writer of the persona. With no persona yet
 * there is nowhere to keep it: absence of a persona is the first-run flag, so
 * inventing one here would skip the names questions.
 */
export async function saveSystemVoiceImpl(
  voiceURI: string,
  filePath: string = voiceSettingsPath()
): Promise<Saved> {
  if (typeof voiceURI !== "string" || voiceURI.length > 512 || /[\u0000-\u001f\u007f]/.test(voiceURI)) {
    return { ok: false, message: "Unknown voice." }
  }
  const { persona } = await readVoiceSettingsImpl(filePath)
  // The page disables the picker in this case too; this is the server's own word on it.
  if (!persona) return { ok: false, message: "Add your names under Profile & language first, then choose a voice." }
  const saved = await saveAssistantPersonaImpl({ ...persona, voiceURI }, filePath)
  return saved.ok ? { ok: true } : saved
}

/** What the UI is allowed to see: never the key itself, only whether one is
 *  set. A settings page that renders a secret back into the DOM is a secret in
 *  every screenshot and every screen-share. */
export type VoiceSettingsView = {
  readAloud: boolean
  speaker: Speaker
  hasElevenLabsKey: boolean
  elevenlabsVoiceId: string | null
  /** Not a secret — the names and languages are what the page greets with and
   *  what the setup form re-opens with, so unlike the key they come back. */
  persona: AssistantPersona | null
}

export async function readVoiceSettingsViewImpl(filePath?: string): Promise<VoiceSettingsView> {
  const { readAloud, speaker, elevenlabsKey, elevenlabsVoiceId, persona } = await readVoiceSettingsImpl(filePath)
  return {
    readAloud,
    speaker,
    hasElevenLabsKey: Boolean(elevenlabsKey),
    elevenlabsVoiceId: elevenlabsVoiceId ?? null,
    persona: persona ?? null,
  }
}

/**
 * The machine-wide persona only — company-first resolution now lives in
 * `lib/assistant/resolve-persona.ts`, which imports this function (and
 * `lib/assistant/company-persona.ts`'s reader) to build the fallback chain.
 * This file stays machine-`voice.json`-only and never imports either of
 * those two modules back, on purpose: `resolve-persona.ts` is the one place
 * that is allowed to know both leaves exist.
 */
export async function readAssistantPersonaImpl(filePath?: string): Promise<AssistantPersona | null> {
  return (await readVoiceSettingsImpl(filePath)).persona ?? null
}
