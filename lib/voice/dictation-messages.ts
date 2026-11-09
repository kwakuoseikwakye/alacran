/**
 * Why dictation ended, in one sentence the person can act on. "completed" and
 * "cancelled" are the ordinary endings and say nothing; every other reason
 * says something, so a press never ends in silence (v143/v146).
 */

const UNAVAILABLE = "Dictation isn't available here. Press Fn twice to use your Mac's own dictation."
const RETRY = "Dictation stopped. Try again."

/** Where the reset lives; the denied messages link this phrase to it. */
export const DICTATION_SETTINGS_PHRASE = "Preferences › Voice"
export const DICTATION_SETTINGS_HREF = "/system/settings#voice"

export function dictationMessage(reason: string): string | null {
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
    // unsupported, on-device-unavailable, recognizer-unavailable, helper-failed,
    // and anything a newer shell invents: the Mac's own dictation still works.
    default:
      return UNAVAILABLE
  }
}
