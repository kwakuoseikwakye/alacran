"use client"

import { useId, useRef, useState } from "react"
import { ASSISTANT_LANGUAGES, DEFAULT_ASSISTANT_LANGUAGE } from "@/lib/assistant/languages"
import { MAX_PERSONA_NAME_LENGTH, type AssistantPersona } from "@/lib/assistant/persona"
import { saveAssistantPersona } from "@/lib/voice/voice-actions"

/**
 * The names and languages, under Preferences › Profile & language. The voice
 * that reads replies is chosen under Preferences › Voice, and this form never
 * sends it, so saving names keeps the chosen voice.
 *
 * A value import from `lib/assistant/persona` is safe from a client component
 * because that module is deliberately isomorphic; the module that READS and
 * WRITES this on disk is `lib/voice/settings-impl`, which is not.
 */
export function PersonaForm({
  initial,
  submitLabel = "Save",
  onSaved,
}: {
  initial: AssistantPersona | null
  submitLabel?: string
  onSaved?: (persona: AssistantPersona) => void
}) {
  const ids = useId()
  const [assistantName, setAssistantName] = useState(initial?.assistantName ?? "")
  const [userName, setUserName] = useState(initial?.userName ?? "")
  const [spokenLanguage, setSpokenLanguage] = useState(initial?.spokenLanguage ?? DEFAULT_ASSISTANT_LANGUAGE)
  const [replyLanguage, setReplyLanguage] = useState(initial?.replyLanguage ?? DEFAULT_ASSISTANT_LANGUAGE)
  const [status, setStatus] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  /** Until someone picks a reply language on purpose, it follows the one they
   *  speak — "answer me in the language I asked in" is what almost everyone
   *  means, and the two-way choice is for the minority who don't. */
  const replyTouched = useRef(Boolean(initial && initial.replyLanguage !== initial.spokenLanguage))

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    setSaving(true)
    setStatus(null)
    const result = await saveAssistantPersona({ assistantName, userName, spokenLanguage, replyLanguage })
    setSaving(false)
    if (!result.ok) {
      setStatus(result.message)
      return
    }
    setStatus("Saved.")
    onSaved?.(result.persona)
  }

  return (
    <form className="asst-setup-form" onSubmit={submit}>
      <div className="asst-setup-field">
        <label htmlFor={`${ids}-assistant`}>What do you want to call me?</label>
        <input
          id={`${ids}-assistant`}
          value={assistantName}
          onChange={(event) => setAssistantName(event.target.value)}
          maxLength={MAX_PERSONA_NAME_LENGTH}
          placeholder="Jarvis"
          autoComplete="off"
          spellCheck={false}
        />
      </div>

      <div className="asst-setup-field">
        <label htmlFor={`${ids}-user`}>And what should I call you?</label>
        <input
          id={`${ids}-user`}
          value={userName}
          onChange={(event) => setUserName(event.target.value)}
          maxLength={MAX_PERSONA_NAME_LENGTH}
          placeholder="Your name"
          autoComplete="off"
          spellCheck={false}
        />
      </div>

      <div className="asst-setup-row">
        <div className="asst-setup-field">
          <label htmlFor={`${ids}-spoken`}>You&rsquo;ll speak</label>
          <select
            id={`${ids}-spoken`}
            value={spokenLanguage}
            onChange={(event) => {
              setSpokenLanguage(event.target.value)
              if (!replyTouched.current) setReplyLanguage(event.target.value)
            }}
          >
            {ASSISTANT_LANGUAGES.map((language) => (
              <option key={language.code} value={language.code} className="bg-os-surface text-os-text">
                {language.label}
              </option>
            ))}
          </select>
        </div>

        <div className="asst-setup-field">
          <label htmlFor={`${ids}-reply`}>I&rsquo;ll answer in</label>
          <select
            id={`${ids}-reply`}
            value={replyLanguage}
            onChange={(event) => {
              replyTouched.current = true
              setReplyLanguage(event.target.value)
            }}
          >
            {ASSISTANT_LANGUAGES.map((language) => (
              <option key={language.code} value={language.code} className="bg-os-surface text-os-text">
                {language.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="asst-setup-actions">
        <button type="submit" className="asst-setup-save" disabled={saving}>
          {saving ? "Saving…" : submitLabel}
        </button>
        {status && <span className="asst-setup-status">{status}</span>}
      </div>
    </form>
  )
}
