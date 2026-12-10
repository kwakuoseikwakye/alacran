/**
 * The mac shell's microphone escape hatch, when the page is running inside it.
 *
 * Dictation's microphone and speech-recognition permissions belong to the
 * shell's speech helper ("Alacran Speech"), and macOS files them against an
 * ad-hoc code signature — so an update can leave a stale record that no prompt
 * replaces. Only the main process can clear it (`tccutil reset`, scoped to the
 * helper's id); the helper then asks again on the next press. See the macOS
 * shell's wireMicrophoneReset.
 *
 * Runtime-only and absent everywhere else — browser, Linux shell, `next dev`
 * — the same shape as lib/updates/desktop-updater.ts, which is where the
 * `window.alacran` bridge is typed.
 */

/** "reset" from current shells; macOS's own vocabulary from shells before the helper existed. */
export type MicStatus = "reset" | "granted" | "denied" | "restricted" | "not-determined" | "unknown"

export type DesktopMic = {
  /** Clears the filed decisions. Current shells answer "reset" and ask nothing. */
  force: () => Promise<{ status: MicStatus }>
  /** Old shells only; nothing calls it. Kept so their bridge still type-checks. */
  ask?: () => Promise<{ status: MicStatus }>
}

export function desktopMic(): DesktopMic | null {
  if (typeof window === "undefined") return null
  return window.alacran?.mic ?? null
}

export const MIC_RESET_DONE =
  "Done. macOS will ask again for Alacran Speech the next time you press the microphone."

/**
 * What to tell the user after a reset. Current shells only reset, so there is
 * one answer. The rest is an older shell that also asked for the microphone
 * for Alacrán itself, and its three outcomes still need their own next step.
 */
export function micResetMessage(status: MicStatus): string {
  if (status === "reset") return MIC_RESET_DONE
  if (status === "granted") return "Microphone allowed. Press the microphone in any chat."
  if (status === "not-determined") return "macOS didn't ask. Quit Alacrán, open it again, then press this once more."
  return "Still blocked. Allow Alacrán under Privacy & Security › Microphone, then quit and reopen it."
}
