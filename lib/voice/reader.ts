/**
 * Reading a reply aloud, in the page (Ruling 6/7). A plain module, not a
 * component file, so its pure parts are testable and importable anywhere.
 *
 * One reading at a time per page: starting one, or `stopReading()`, ends the
 * previous one — its audio stops, its object URL is released, and a fetch
 * still in flight is aborted and ignored.
 */
import { cancelSpeech, getSpeechVoices, pickVoice } from "@/lib/speech"
import type { AssistantTurn } from "@/lib/chat/thread"
import type { Speaker } from "./settings-impl"
import { speakableText } from "./speakable-text"

export const READ_FALLBACK_NOTE = "ElevenLabs didn't answer — used this Mac's voice."
export const READ_REFUSED_NOTE = "ElevenLabs refused the key."

export type ReadOptions = { speaker: Speaker; voiceURI?: string; language: string }

/** Plays something; calls `done` once when it ends or fails; returns a stopper. */
type Play = (done: () => void) => () => void

export type ReaderDeps = {
  fetch: typeof fetch
  /** This Mac's voice. */
  system: (text: string, voiceURI: string | undefined, language: string) => Play
  /** An audio file the route returned. Rejects when it cannot play. */
  audio: (blob: Blob) => Promise<Play>
}

/** The text to read for a finished answer, or null: only a finished, successful answer, and only when read-aloud is on. */
export function replyToRead(answer: Pick<AssistantTurn, "status" | "text" | "failure">, on: boolean): string | null {
  if (!on || answer.status !== "finished" || answer.failure) return null
  const text = speakableText(answer.text)
  return text || null
}

let stopCurrent: (() => void) | null = null
let generation = 0
const listeners = new Set<() => void>()
// Once per page each, so the actionable 401 note still shows after a "didn't answer" one.
const noted = { refused: false, fallback: false }
// Held here, not only in the promise: a new chat's first reply finishes after
// the chat has remounted at its own address, and the new instance shows it.
let pendingNote: string | null = null

/** The note waiting to be shown, once: returns it and clears it. */
export function takeReadNote(): string | null {
  const note = pendingNote
  pendingNote = null
  return note
}

function setCurrent(stop: (() => void) | null) {
  stopCurrent = stop
  listeners.forEach((l) => l())
}

export function isReading(): boolean {
  return stopCurrent !== null
}

/** Called when reading starts or stops, and when a note is waiting (`takeReadNote`). */
export function subscribeReading(onChange: () => void): () => void {
  listeners.add(onChange)
  return () => {
    listeners.delete(onChange)
  }
}

/** Ends whatever is being read (send, Stop, dictation, leaving the chat, the button). */
export function stopReading(): void {
  generation++
  // A stopped reading's note belongs to nothing on screen any more.
  pendingNote = null
  const stop = stopCurrent
  if (stop) {
    setCurrent(null)
    stop()
  }
}

/**
 * Reads `text`. Resolves with a note to show the person, or null, and leaves
 * the same note for `takeReadNote()`, which is what the chat uses. Each note is
 * given once per page: a missing network would otherwise repeat it under
 * every reply.
 */
export async function readAloud(text: string, opts: ReadOptions, deps: ReaderDeps = browserDeps): Promise<string | null> {
  stopReading()
  const mine = ++generation
  const live = () => mine === generation

  // A Play may finish before it returns (no speechSynthesis, a clip that is
  // already over): only a still-running one becomes the current reading.
  const start = (play: Play) => {
    let ended = false
    const stop = play(() => {
      ended = true
      if (live()) setCurrent(null)
    })
    if (!live()) stop()
    else if (!ended) setCurrent(stop)
  }
  const playSystem = () => start(deps.system(text, opts.voiceURI, opts.language))

  if (opts.speaker !== "elevenlabs") {
    playSystem()
    return null
  }

  const controller = new AbortController()
  setCurrent(() => controller.abort())
  let status = 0
  try {
    const res = await deps.fetch("/api/voice/speak", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
      signal: controller.signal,
    })
    status = res.status
    if (!res.ok) throw new Error("not ok")
    const blob = await res.blob()
    if (!live()) return null
    start(await deps.audio(blob))
    return null
  } catch {
    if (!live()) return null
    playSystem()
    const kind = status === 401 ? "refused" : "fallback"
    if (noted[kind]) return null
    noted[kind] = true
    const note = kind === "refused" ? READ_REFUSED_NOTE : READ_FALLBACK_NOTE
    pendingNote = note
    // Subscribers take it, including a chat that remounted after this began.
    listeners.forEach((l) => l())
    return note
  }
}

const browserDeps: ReaderDeps = {
  fetch: (...args) => fetch(...args),
  system: (text, voiceURI, language) => (done) => {
    if (typeof window === "undefined" || !window.speechSynthesis) {
      done()
      return () => {}
    }
    cancelSpeech()
    const utterance = new SpeechSynthesisUtterance(text)
    const voice = pickVoice(getSpeechVoices(), voiceURI, language)
    if (voice) utterance.voice = voice
    utterance.lang = voice?.lang ?? language
    utterance.onend = done
    utterance.onerror = done
    window.speechSynthesis.speak(utterance)
    return () => {
      utterance.onend = null
      utterance.onerror = null
      cancelSpeech()
    }
  },
  audio: async (blob) => {
    const url = URL.createObjectURL(blob)
    const el = new Audio(url)
    let released = false
    let finished = false
    let onDone: (() => void) | null = null
    const release = () => {
      if (released) return
      released = true
      el.onended = el.onerror = null
      el.pause()
      el.removeAttribute("src")
      el.load()
      URL.revokeObjectURL(url)
    }
    // Attached before play(), so a clip that ends at once is still seen ending.
    el.onended = el.onerror = () => {
      finished = true
      release()
      onDone?.()
    }
    try {
      await el.play()
    } catch (error) {
      release()
      throw error
    }
    return (done) => {
      if (finished) done()
      else onDone = done
      return release
    }
  },
}
