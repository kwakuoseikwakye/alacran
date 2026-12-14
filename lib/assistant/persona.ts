import { DEPARTMENT_PALETTE } from "@/lib/os/departments/palette"
import { DEFAULT_ASSISTANT_LANGUAGE, languageName } from "./languages"

/**
 * Who the assistant is, who it is talking to, and the standing rules it is
 * governed by on every spoken or typed question.
 *
 * **The rules live in the prompt, not in a `.claude/skills/` file, and that is
 * deliberate.** The cross-company run's cwd is an empty app-owned directory
 * (`assistantWorkspaceDir`), so there is no repo for a skill file to be
 * discovered in at all; the per-company run has one, but skill discovery is
 * the executor's own behaviour and `autoLoadsCompanyContext` is true for
 * exactly one of the three registered executors. A rule that decides whether a
 * secret gets read out loud cannot be conditional on which CLI happens to look
 * in which folder.
 *
 * Isomorphic on purpose — the setup form and the assistant page both import
 * from here, and a `node:fs` import would fail `next build` while passing both
 * tsc and vitest (v61). The persona is READ and WRITTEN in
 * `lib/voice/settings-impl.ts`, which already owns that file.
 */
export type AssistantPersona = {
  /** What the user decided to call the assistant. */
  assistantName: string
  /** What the assistant calls the user. */
  userName: string
  /** BCP-47 tag the user speaks — the listening default on the assistant page. */
  spokenLanguage: string
  /** BCP-47 tag the assistant answers in — drives both the prompt and which
   *  `speechSynthesis` voice reads the answer. Separate from `spokenLanguage`
   *  because "I speak Japanese, answer me in English" is a real request, and so
   *  is its reverse. */
  replyLanguage: string
  /**
   * The chosen `SpeechSynthesisVoice.voiceURI`, or empty for "let the app
   * pick".
   *
   * A URI rather than a name because names are not unique across engines and
   * are localised on some platforms. Empty is a real, supported value — not
   * every machine has a voice worth naming — and `pickVoice` then falls back to
   * a deterministic choice for the reply language.
   */
  voiceURI: string
}

/** Long enough for a real name, short enough that a paste accident cannot
 *  become half the prompt. */
export const MAX_PERSONA_NAME_LENGTH = 40

/**
 * These names are typed by the user about themselves, so this is not an
 * untrusted-input boundary in the `prefetch/untrusted-fence.ts` sense. It is
 * still the one place user text reaches a prompt without passing through a
 * question, so newlines are collapsed rather than kept: a "name" containing
 * line breaks could otherwise forge a section header in the block below, and
 * nobody's actual name needs one.
 */
export function sanitizePersonaName(raw: string): string {
  return raw.replace(/\s+/g, " ").trim().slice(0, MAX_PERSONA_NAME_LENGTH)
}

/**
 * Tolerant, and returns null rather than throwing: this parses a file a newer
 * version of the app may have written, and the same rule
 * `readVoiceSettingsImpl` follows applies — a settings file from the future
 * must never brick the assistant, it just falls back to no persona.
 */
export function normalizePersona(raw: unknown): AssistantPersona | null {
  if (typeof raw !== "object" || raw === null) return null
  const { assistantName, userName, spokenLanguage, replyLanguage, voiceURI } = raw as Record<string, unknown>
  const assistant = typeof assistantName === "string" ? sanitizePersonaName(assistantName) : ""
  const user = typeof userName === "string" ? sanitizePersonaName(userName) : ""
  // A persona with no name in either direction is not a persona — it is an
  // empty form that got saved, and treating it as set would skip setup forever.
  if (!assistant && !user) return null
  return {
    assistantName: assistant,
    userName: user,
    spokenLanguage: typeof spokenLanguage === "string" && spokenLanguage ? spokenLanguage : DEFAULT_ASSISTANT_LANGUAGE,
    replyLanguage: typeof replyLanguage === "string" && replyLanguage ? replyLanguage : DEFAULT_ASSISTANT_LANGUAGE,
    // Absent for every persona saved before voices were selectable, which is
    // the same thing as "let the app pick" — so it needs no migration.
    voiceURI: typeof voiceURI === "string" ? voiceURI : "",
  }
}

/** Who the assistant is and what language it answers in; the chat's standing rules live in lib/chat-engine/seed.ts. */
export function personaIdentity(persona: AssistantPersona | null): string {
  const replyIn = languageName(persona?.replyLanguage ?? DEFAULT_ASSISTANT_LANGUAGE)
  const identity = [
    persona?.assistantName ? `Your name is ${persona.assistantName}, because that is what they chose to call you.` : "",
    persona?.userName ? `They are called ${persona.userName}. Use their name occasionally, not every turn.` : "",
  ]
    .filter(Boolean)
    .join(" ")
  return `${identity ? `${identity}\n\n` : ""}Reply in ${replyIn}, whatever language the question arrived in.`
}

/**
 * Departments change through the app (locks, a revision check, one commit: lib/os/departments/mutations.ts), not
 * by editing files, so the chat proposes and the person confirms on a card. Everything else the chat does itself.
 */
export function departmentProposalRules(them: string): string {
  return `Departments:
- Creating one: when ${them} asks you to create or add a department, ask what it is for if they haven't said: never invent the purpose. Once you have a name and a purpose, answer in one or two sentences and append:
<action_proposal>
{
  "companyId": "<id of target company>",
  "commandId": "create_department",
  "actionType": "create_department",
  "label": "Add <name> department",
  "fields": { "name": "<name>", "purpose": "<one line, in their words>", "color": "<one of: ${DEPARTMENT_PALETTE.map((c) => `${c.hex} (${c.name})`).join(", ")}>" }
}
</action_proposal>
  They will see the values and can change them before confirming. Say plainly that nothing is created until they press the button.
- Changing a department: when ${them} asks to rename or change a department, be sure which department it is and what should change. For "slug", use the folder name shown in brackets after that department in the company's department list (Sales Ops (folder: sales-ops) means sales-ops). If no folder name is shown for that department, ask which one it is instead; never invent one. Then answer in one or two sentences and append:
<action_proposal>
{
  "companyId": "<id of target company>",
  "commandId": "edit_department",
  "actionType": "edit_department",
  "label": "Change <name>",
  "fields": { "slug": "<folder name from the list>", "name": "<new name>", "purpose": "<one line, in their words>", "color": "<one of: ${DEPARTMENT_PALETTE.map((c) => `${c.hex} (${c.name})`).join(", ")}>" }
}
</action_proposal>
  Only "slug" is required in "fields". Leave out "name", "purpose" and "color" unless ${them} asked to change them, and never invent a new purpose. They will see the values and can change them before saving. Nothing changes until they press the button.
- Removing a department: when ${them} asks to remove a department, be sure which one (same rule), then answer in one or two sentences and append:
<action_proposal>
{
  "companyId": "<id of target company>",
  "commandId": "remove_department",
  "actionType": "remove_department",
  "label": "Remove <name>",
  "fields": { "slug": "<department folder name>" }
}
</action_proposal>
  Say plainly that they will be shown exactly what happens first, and that nothing changes until they press the button.`
}

