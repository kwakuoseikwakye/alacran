/**
 * The mac shell's on-device dictation, when the page is running inside a shell
 * that has it.
 *
 * Why a shell call and not the Web Speech API: the browser's recognizer sends
 * the audio to a server, and the promise here is that no audio leaves the Mac.
 * The shell runs a small helper app with `requiresOnDeviceRecognition`, which
 * ends with `on-device-unavailable` rather than ever falling back to Apple's
 * servers.
 *
 * Runtime-only and absent everywhere else — browser, Linux shell, `next dev`,
 * and a mac shell built before dictation existed (that one still sets
 * `data-shell`, which is how the button knows to explain Fn-Fn instead). Same
 * shape as lib/desktop-folder-picker.ts; `window.alacran` is typed in
 * lib/updates/desktop-updater.ts.
 */

export type DictationTranscript = {
  /** Cumulative for the session: each event replaces the last, never adds to it. */
  text: string
  final: boolean
}

export type DesktopDictation = {
  start: (opts: { locale?: string }) => Promise<{ ok: true } | { ok: false; reason: string }>
  /** Finish: the final text arrives, then the session ends with "completed". */
  stop: () => Promise<void>
  /** End now and discard. */
  cancel: () => Promise<void>
  onTranscript: (cb: (t: DictationTranscript) => void) => () => void
  /** "completed" | "cancelled" | a failure reason (see lib/voice/dictation-messages.ts). */
  onEnd: (cb: (e: { reason: string }) => void) => () => void
}

export function desktopDictation(): DesktopDictation | null {
  if (typeof window === "undefined") return null
  return window.alacran?.dictation ?? null
}

/**
 * Whether to show a mic at all: real dictation when the bridge is there, the
 * Fn-Fn explanation in a Mac shell without it (that copy is Mac-only), and
 * nothing in a browser, Linux, or any other shell. Client-only — call it in an
 * effect, never during render (React #418).
 */
export function dictationMicShown(): boolean {
  if (typeof document === "undefined") return false
  return desktopDictation() !== null || document.documentElement.getAttribute("data-shell") === "mac"
}

// One session per window, so one counter per window. Bumped on every outside
// cancel, so a transcript already in flight when the person pressed Send
// cannot refill the box they just emptied.
let generation = 0

export function dictationGeneration(): number {
  return generation
}

/** Ends any dictation in this window (send, Stop, leaving) and makes its late events stale. */
export function cancelDictation(bridge: DesktopDictation | null = desktopDictation()): void {
  generation++
  bridge?.cancel().catch(() => {})
}
