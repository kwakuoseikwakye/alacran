/**
 * Why dictation ended, in one sentence the person can act on. "completed" and
 * "cancelled" are the ordinary endings and say nothing; every other reason
 * says something, so a press never ends in silence (v143/v146).
 */

import { ASSISTANT_LANGUAGES } from "@/lib/assistant/languages"

const UNAVAILABLE = "Dictation isn't available here. Press Fn twice to use your Mac's own dictation."
const RETRY = "Dictation stopped. Try again."

/** Where the reset lives; the denied messages link this phrase to it. */
export const DICTATION_SETTINGS_PHRASE = "Preferences › Help & about"
export const DICTATION_SETTINGS_HREF = "/system/settings#about"

/**
 * The language has no on-device model. Never suggests Fn-Fn: macOS's own
 * dictation, for a language with no on-device model, sends the audio to Apple.
 */
export function languageNotSetUp(locale: string): string {
  const name = ASSISTANT_LANGUAGES.find((l) => l.code === locale)?.name ?? "This language's"
  return `${name} dictation isn't set up on this Mac yet. Add it in System Settings › Keyboard › Dictation, then try again.`
}

export function dictationMessage(reason: string, locale: string): string | null {
  switch (reason) {
    case "completed":
    case "cancelled":
      return null
    case "mic-denied":
      return `Alacrán can't use the microphone. Reset it in ${DICTATION_SETTINGS_PHRASE}.`
    case "speech-denied":
      return `Alacrán can't use speech recognition. Reset it in ${DICTATION_SETTINGS_PHRASE}.`
    case "audio-failed":
    case "recognition-failed":
      return RETRY
    case "on-device-unavailable":
    case "recognizer-unavailable":
      return languageNotSetUp(locale)
    // unsupported, helper-failed, and anything a newer shell invents: the
    // Mac's own dictation still works.
    default:
      return UNAVAILABLE
  }
}
