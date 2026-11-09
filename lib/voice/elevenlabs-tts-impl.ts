import { readVoiceSettingsImpl, type VoiceSettings } from "./settings-impl"
import { SPEAKABLE_MAX } from "./speakable-text"

export const ELEVENLABS_DEFAULT_VOICE = "21m00Tcm4TlvDqnzLvMs"
export const ELEVENLABS_MODEL = "eleven_multilingual_v2"

export const TTS_REFUSED_KEY = "ElevenLabs refused the key."
export const TTS_NO_ANSWER = "ElevenLabs didn't answer."

export type TtsResult =
  | { ok: true; audio: ReadableStream<Uint8Array> }
  | { ok: false; status: number; message: string }

/**
 * Turns reply text into audio with the user's own ElevenLabs key (Ruling 7).
 * The key is read here, server-side, and goes only into the upstream request
 * header: never into a result, a message, or a log. Every failure is one of a
 * few fixed sentences, so nothing upstream sent — nor any thrown error that
 * could quote the request — reaches the page.
 *
 * 401 stays its own answer (v142): a refused key is fixed in Preferences, any
 * other failure is ElevenLabs' side or the network.
 */
export async function elevenLabsSpeakImpl(
  text: unknown,
  fetchFn: typeof fetch = fetch,
  readSettings: () => Promise<VoiceSettings> = () => readVoiceSettingsImpl()
): Promise<TtsResult> {
  if (typeof text !== "string" || !text.trim()) return { ok: false, status: 400, message: "Nothing to read." }
  if (text.length > SPEAKABLE_MAX) return { ok: false, status: 413, message: "That's too long to read aloud." }
  const settings = await readSettings().catch(() => null)
  const key = settings?.elevenlabsKey
  if (!key) return { ok: false, status: 409, message: "No ElevenLabs key is saved." }
  // A saved key is not consent: only the chosen speaker sends reply text off this Mac.
  if (settings.speaker !== "elevenlabs") return { ok: false, status: 409, message: "ElevenLabs isn't the chosen voice." }
  const voiceId = settings.elevenlabsVoiceId ?? ELEVENLABS_DEFAULT_VOICE

  let upstream: Response
  try {
    upstream = await fetchFn(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}`, {
      method: "POST",
      headers: { "xi-api-key": key, "Content-Type": "application/json", Accept: "audio/mpeg" },
      body: JSON.stringify({ text, model_id: ELEVENLABS_MODEL }),
    })
  } catch {
    return { ok: false, status: 502, message: TTS_NO_ANSWER }
  }
  if (upstream.status === 401) return { ok: false, status: 401, message: TTS_REFUSED_KEY }
  if (!upstream.ok || !upstream.body) return { ok: false, status: 502, message: TTS_NO_ANSWER }
  return { ok: true, audio: upstream.body }
}
