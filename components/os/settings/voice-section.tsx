"use client"

import { useEffect, useId, useState } from "react"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { Section, Row } from "@/components/settings-sections"
import {
  cancelSpeech,
  isNoveltyVoice,
  pickVoice,
  sortVoicesByQuality,
  subscribeToVoices,
  voicesForLanguage,
} from "@/lib/speech"
import { DEFAULT_ASSISTANT_LANGUAGE } from "@/lib/assistant/languages"
import { desktopMic, micResetMessage, type DesktopMic } from "@/lib/voice/desktop-mic"
import { desktopDictation } from "@/lib/desktop-dictation"
import {
  removeElevenLabsKey,
  saveReadAloud,
  saveSpeaker,
  saveSystemVoice,
} from "@/lib/voice/voice-actions"
// Types only: settings-impl imports node:fs, which must never reach the client bundle.
import type { Speaker, VoiceSettingsView } from "@/lib/voice/settings-impl"

/** Shown wherever ElevenLabs can be chosen — it is the one voice that leaves this Mac. */
export const ELEVENLABS_LABEL = "Sends the reply text to ElevenLabs to make the audio."
export const DICTATION_TEXT =
  "Press the microphone in any chat. Speech is turned into text on this Mac; nothing is sent anywhere."
export const DICTATION_ELSEWHERE = "Dictation works in the Mac app."
export const DICTATION_UPDATE =
  "Update the Alacrán app to dictate here. Until then, press Fn twice for your Mac's own dictation."

/** Which Dictation copy is true here: the shell's bridge, a Mac shell too old to have it, or no shell. */
export type DictationHere = "dictation" | "update" | "none"

export function dictationRowText(here: DictationHere): string {
  if (here === "dictation") return DICTATION_TEXT
  if (here === "update") return DICTATION_UPDATE
  return DICTATION_ELSEWHERE
}
/** The system voice lives in the persona, which needs a name first (settings-impl refuses too). */
export const NAMES_FIRST = "Add your names under Profile & language first, then choose a voice."

/**
 * Preferences › Voice. Read-aloud is off by default and the system voice is the
 * default speaker. The ElevenLabs key is write-only here: the page only ever
 * learns whether one is saved.
 */
export function VoiceSection({ initial }: { initial: VoiceSettingsView }) {
  const [readAloud, setReadAloud] = useState(initial.readAloud)
  const [speaker, setSpeaker] = useState<Speaker>(initial.speaker)
  const [hasKey, setHasKey] = useState(initial.hasElevenLabsKey)
  const [keyDraft, setKeyDraft] = useState("")
  const [voiceIdDraft, setVoiceIdDraft] = useState(initial.elevenlabsVoiceId ?? "")
  const [status, setStatus] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // Feature-detected in an effect: reading `window` during render mismatches hydration.
  const [mic, setMic] = useState<DesktopMic | null>(null)
  const [here, setHere] = useState<DictationHere>("none")
  useEffect(() => {
    setMic(desktopMic())
    setHere(
      desktopDictation() ? "dictation" : document.documentElement.getAttribute("data-shell") === "mac" ? "update" : "none"
    )
  }, [])
  const ids = useId()

  async function run(save: () => Promise<{ ok: true } | { ok: false; message: string }>, undo?: () => void) {
    setBusy(true)
    setStatus(null)
    const result = await save()
    setBusy(false)
    if (result.ok) setStatus("Saved.")
    else {
      undo?.()
      setStatus(result.message)
    }
    return result.ok
  }

  function chooseSpeaker(next: Speaker) {
    const prev = speaker
    setSpeaker(next)
    // ElevenLabs without a key waits for the key and its Save button.
    if (next === "system" || hasKey) void run(() => saveSpeaker(next), () => setSpeaker(prev))
  }

  async function saveElevenLabs() {
    const ok = await run(() => saveSpeaker("elevenlabs", keyDraft || undefined, voiceIdDraft))
    if (ok && keyDraft) {
      setHasKey(true)
      setKeyDraft("")
    }
  }

  async function removeKey() {
    const ok = await run(() => removeElevenLabsKey())
    if (ok) {
      setHasKey(false)
      setSpeaker("system")
    }
  }

  return (
    <Section id="voice" title="Voice">
      <Row title="Read replies aloud" description="Your assistant reads its chat replies aloud, in every company.">
        <Switch
          checked={readAloud}
          disabled={busy}
          onCheckedChange={(checked) => {
            setReadAloud(checked)
            void run(() => saveReadAloud(checked), () => setReadAloud(!checked))
          }}
          aria-label="Read replies aloud"
        />
      </Row>

      <div className="space-y-3" role="radiogroup" aria-label="Voice">
        <p className="text-sm font-semibold">Voice</p>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="radio"
            name={`${ids}-speaker`}
            checked={speaker === "system"}
            disabled={busy}
            onChange={() => chooseSpeaker("system")}
          />
          This Mac&apos;s voice (free, offline)
        </label>
        {/* Props straight from the server view: a names-form save revalidates the page, so the
            reply language and "has a persona" follow it without a reload. */}
        {speaker === "system" && (
          <SystemVoicePicker
            initialURI={initial.persona?.voiceURI ?? ""}
            language={initial.persona?.replyLanguage ?? DEFAULT_ASSISTANT_LANGUAGE}
            hasPersona={initial.persona !== null}
          />
        )}

        <label className="flex items-start gap-2 text-sm">
          <input
            type="radio"
            className="mt-1"
            name={`${ids}-speaker`}
            checked={speaker === "elevenlabs"}
            disabled={busy}
            onChange={() => chooseSpeaker("elevenlabs")}
          />
          <span>
            ElevenLabs (your own key)
            <span className="block text-xs text-muted-foreground">{ELEVENLABS_LABEL}</span>
          </span>
        </label>
        {speaker === "elevenlabs" && (
          <div className="asst-setup-form pl-6">
            <div className="asst-setup-field">
              <label htmlFor={`${ids}-key`}>ElevenLabs key</label>
              {hasKey ? (
                <div className="flex items-center gap-3 text-sm">
                  <span>Key saved</span>
                  <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void removeKey()}>
                    Remove
                  </Button>
                </div>
              ) : (
                <input
                  id={`${ids}-key`}
                  type="password"
                  value={keyDraft}
                  onChange={(event) => setKeyDraft(event.target.value)}
                  autoComplete="off"
                  spellCheck={false}
                />
              )}
            </div>
            <div className="asst-setup-field">
              <label htmlFor={`${ids}-voiceid`}>Voice id (optional)</label>
              <input
                id={`${ids}-voiceid`}
                value={voiceIdDraft}
                onChange={(event) => setVoiceIdDraft(event.target.value)}
                placeholder="ElevenLabs' default voice"
                autoComplete="off"
                spellCheck={false}
              />
            </div>
            <div className="asst-setup-actions">
              <button type="button" className="asst-setup-save" disabled={busy} onClick={() => void saveElevenLabs()}>
                {busy ? "Saving…" : "Save"}
              </button>
            </div>
          </div>
        )}
        {status && (
          <p className="text-xs text-muted-foreground" role="status">
            {status}
          </p>
        )}
      </div>

      <DictationRow mic={mic} here={here} />
    </Section>
  )
}

/** A prop rather than its own detection, so which branch renders is testable without a DOM. */
export function DictationRow({ mic, here }: { mic: DesktopMic | null; here: DictationHere }) {
  const [note, setNote] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const description = dictationRowText(here)
  if (!mic) return <Row title="Dictation" description={description} />
  return (
    <>
      <Row title="Dictation" description={description}>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={async () => {
            setBusy(true)
            try {
              setNote(micResetMessage((await mic.force()).status))
            } catch {
              setNote("Couldn't reset it. Quit Alacrán, open it again, then try once more.")
            } finally {
              setBusy(false)
            }
          }}
        >
          Reset microphone permission
        </Button>
      </Row>
      {note && (
        <p className="text-xs text-muted-foreground" role="status">
          {note}
        </p>
      )}
    </>
  )
}

/**
 * The system voice, moved here from the names form. Subscribed rather than
 * read once: `getVoices()` is empty until the engine populates it.
 */
export function SystemVoicePicker({
  initialURI,
  language,
  hasPersona,
}: {
  initialURI: string
  language: string
  hasPersona: boolean
}) {
  const id = useId()
  const [voiceURI, setVoiceURI] = useState(initialURI)
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([])
  const [status, setStatus] = useState<string | null>(null)
  useEffect(() => subscribeToVoices(setVoices), [])
  useEffect(() => () => cancelSpeech(), [])

  const inLanguage = voicesForLanguage(voices, language)
  // Best first, with the same scoring the automatic choice uses, so the top of
  // this list and "Choose automatically" cannot disagree (v147).
  const options = sortVoicesByQuality(inLanguage.length > 0 ? inLanguage : voices, language)

  // A saved voice `pickVoice` won't honour — a gimmick one, or one not in the
  // (local-only) list, such as a network voice — shows as "Choose
  // automatically", because that is what it gets. In an effect: the list is
  // empty on mount.
  useEffect(() => {
    if (!voiceURI || voices.length === 0) return
    const saved = voices.find((voice) => voice.voiceURI === voiceURI)
    if (!saved || isNoveltyVoice(saved)) setVoiceURI("")
  }, [voices, voiceURI])

  // Detected in an effect, never during render (React #418).
  const [onMac, setOnMac] = useState(false)
  useEffect(() => setOnMac(navigator.userAgent.includes("Mac")), [])

  async function choose(next: string) {
    const prev = voiceURI
    setVoiceURI(next)
    setStatus(null)
    const result = await saveSystemVoice(next)
    if (!result.ok) {
      setVoiceURI(prev)
      setStatus(result.message)
    }
  }

  const preview = () => {
    const voice = pickVoice(voices, voiceURI, language)
    if (!voice) return
    cancelSpeech()
    const utterance = new SpeechSynthesisUtterance("Hello, this is how I'll read your replies.")
    utterance.voice = voice
    utterance.lang = voice.lang
    window.speechSynthesis.speak(utterance)
  }

  return (
    <div className="asst-setup-field pl-6">
      <label htmlFor={id} className="sr-only">
        This Mac&apos;s voice
      </label>
      <div className="asst-setup-voice">
        <select
          id={id}
          value={voiceURI}
          onChange={(event) => void choose(event.target.value)}
          disabled={!hasPersona || voices.length === 0}
        >
          <option value="">{voices.length === 0 ? "Loading voices…" : "Choose automatically"}</option>
          {options.map((voice) => (
            <option key={voice.voiceURI} value={voice.voiceURI}>
              {voice.name} ({voice.lang})
              {isNoveltyVoice(voice) ? " · sound effect" : ""}
            </option>
          ))}
        </select>
        <button type="button" className="asst-setup-preview" onClick={preview} disabled={!hasPersona || voices.length === 0} title="Hear this voice">
          Preview
        </button>
      </div>
      {!hasPersona && <p className="asst-setup-status">{NAMES_FIRST}</p>}
      {status && <p className="asst-setup-status">{status}</p>}
      {onMac && (
        <p className="asst-setup-hint">
          Want a better one? macOS has free high-quality voices it does not install by default.{" "}
          <a href="x-apple.systempreferences:com.apple.preference.universalaccess" target="_blank" rel="noreferrer">
            Open Accessibility settings
          </a>{" "}
          → Spoken Content → System Voice → Manage Voices, then pick any marked Premium or Enhanced. They show up here
          once downloaded.
        </p>
      )}
    </div>
  )
}
