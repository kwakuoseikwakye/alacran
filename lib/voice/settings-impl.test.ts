import { describe, expect, it, beforeEach, afterEach } from "vitest"
import { mkdtemp, rm, readFile, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import {
  readVoiceSettingsImpl,
  readVoiceSettingsViewImpl,
  saveAssistantPersonaImpl,
  saveReadAloudImpl,
  saveSpeakerImpl,
  saveSystemVoiceImpl,
  removeElevenLabsKeyImpl,
} from "./settings-impl"

let dir: string
let file: string

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "voice-settings-"))
  file = path.join(dir, "voice.json")
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

const PERSONA = { assistantName: "Jarvis", userName: "Sam", spokenLanguage: "ja-JP", replyLanguage: "en-US", voiceURI: "urn:Samantha" }
const onDisk = async () => JSON.parse(await readFile(file, "utf-8")) as Record<string, unknown>
const mode = async () => (await stat(file)).mode & 0o777

describe("readVoiceSettingsImpl", () => {
  it("defaults to read-aloud off and this Mac's voice", async () => {
    expect(await readVoiceSettingsImpl(file)).toEqual({ readAloud: false, speaker: "system" })
  })

  it("survives a corrupt file", async () => {
    await writeFile(file, "{not json")
    expect(await readVoiceSettingsImpl(file)).toEqual({ readAloud: false, speaker: "system" })
  })

  it("falls back to the system voice when ElevenLabs is chosen but no key is stored", async () => {
    await writeFile(file, JSON.stringify({ readAloud: true, speaker: "elevenlabs" }))
    expect(await readVoiceSettingsImpl(file)).toEqual({ readAloud: true, speaker: "system" })
  })

  it("treats a key that fails the write-time check as absent, for both the new and the migrated field", async () => {
    for (const bad of ["two words here", "short", "line\nbreak-key-1234", 42]) {
      await writeFile(file, JSON.stringify({ speaker: "elevenlabs", elevenlabsKey: bad }))
      expect(await readVoiceSettingsImpl(file)).toEqual({ readAloud: false, speaker: "system" })
      await writeFile(file, JSON.stringify({ providerId: "elevenlabs", apiKey: bad }))
      expect((await readVoiceSettingsImpl(file)).elevenlabsKey).toBeUndefined()
    }
    expect((await readVoiceSettingsViewImpl(file)).hasElevenLabsKey).toBe(false)
  })

  it("ignores a voice id that could not be a voice id", async () => {
    await writeFile(file, JSON.stringify({ elevenlabsKey: "sk_1234567890", elevenlabsVoiceId: "../../x" }))
    expect((await readVoiceSettingsImpl(file)).elevenlabsVoiceId).toBeUndefined()
  })
})

describe("migration from the pre-1.0 shape", () => {
  const OLD = {
    persona: PERSONA,
    assistantExecutorId: "claude-code",
    elevenlabs: { agentId: "a", toolId: "t", voiceId: "v" },
    autoDispatchCompanies: ["acme"],
  }

  it("keeps an ElevenLabs key, and drops every assistant-era field on the next write, owner-only", async () => {
    await writeFile(file, JSON.stringify({ ...OLD, providerId: "elevenlabs", apiKey: "sk_eleven_secret" }))
    expect(await readVoiceSettingsImpl(file)).toEqual({
      readAloud: false,
      speaker: "system",
      elevenlabsKey: "sk_eleven_secret",
      persona: PERSONA,
    })

    await saveReadAloudImpl(true, file)
    expect(await onDisk()).toEqual({ readAloud: true, speaker: "system", elevenlabsKey: "sk_eleven_secret", persona: PERSONA })
    expect(await mode()).toBe(0o600)
  })

  it("drops a Deepgram key on the next write", async () => {
    await writeFile(file, JSON.stringify({ ...OLD, providerId: "deepgram", apiKey: "dg-secret" }))
    expect((await readVoiceSettingsImpl(file)).elevenlabsKey).toBeUndefined()

    await saveReadAloudImpl(false, file)
    const raw = await readFile(file, "utf-8")
    expect(raw).not.toContain("dg-secret")
    expect(raw).not.toMatch(/providerId|apiKey|assistantExecutorId|autoDispatchCompanies|agentId/)
    expect(await mode()).toBe(0o600)
  })
})

describe("saveSpeakerImpl", () => {
  it("refuses ElevenLabs with no key, and an unknown speaker", async () => {
    expect(await saveSpeakerImpl("elevenlabs", undefined, undefined, file)).toEqual({
      ok: false,
      message: "Paste your ElevenLabs key first.",
    })
    expect((await saveSpeakerImpl("deepgram", undefined, undefined, file)).ok).toBe(false)
  })

  it("stores the key owner-only, keeps it when switching without one, and keeps the persona", async () => {
    await saveAssistantPersonaImpl(PERSONA, file)
    expect(await saveSpeakerImpl("elevenlabs", "  sk_eleven_secret ", "abc123", file)).toEqual({ ok: true })
    expect(await mode()).toBe(0o600)

    await saveSpeakerImpl("system", undefined, undefined, file)
    await saveSpeakerImpl("elevenlabs", undefined, undefined, file)
    expect(await readVoiceSettingsImpl(file)).toEqual({
      readAloud: false,
      speaker: "elevenlabs",
      elevenlabsKey: "sk_eleven_secret",
      elevenlabsVoiceId: "abc123",
      persona: PERSONA,
    })
  })

  it("clears the voice id on an empty one, and refuses a malformed key or voice id", async () => {
    await saveSpeakerImpl("elevenlabs", "sk_eleven_secret", "abc123", file)
    await saveSpeakerImpl("elevenlabs", undefined, "", file)
    expect((await readVoiceSettingsImpl(file)).elevenlabsVoiceId).toBeUndefined()
    expect((await saveSpeakerImpl("elevenlabs", "two words here", undefined, file)).ok).toBe(false)
    expect((await saveSpeakerImpl("elevenlabs", undefined, "a/b", file)).ok).toBe(false)
  })

  it("Remove forgets the key and goes back to this Mac's voice", async () => {
    await saveSpeakerImpl("elevenlabs", "sk_eleven_secret", undefined, file)
    await removeElevenLabsKeyImpl(file)
    expect(await readVoiceSettingsImpl(file)).toEqual({ readAloud: false, speaker: "system" })
    expect(await readFile(file, "utf-8")).not.toContain("sk_eleven_secret")
  })
})

describe("readVoiceSettingsViewImpl", () => {
  it("reports that a key exists without ever returning it", async () => {
    await saveSpeakerImpl("elevenlabs", "sk_eleven_secret", "abc123", file)
    const view = await readVoiceSettingsViewImpl(file)
    expect(view).toEqual({
      readAloud: false,
      speaker: "elevenlabs",
      hasElevenLabsKey: true,
      elevenlabsVoiceId: "abc123",
      persona: null,
    })
    expect(JSON.stringify(view)).not.toContain("sk_eleven_secret")
  })
})

describe("the persona and the voice share one writer", () => {
  it("round-trips the persona through the view, and refuses an empty one", async () => {
    expect(await saveAssistantPersonaImpl(PERSONA, file)).toEqual({ ok: true, persona: PERSONA })
    expect((await readVoiceSettingsViewImpl(file)).persona).toEqual(PERSONA)
    expect((await saveAssistantPersonaImpl({ assistantName: "", userName: " " }, file)).ok).toBe(false)
  })

  /** Both directions: the failure only appears on the SECOND save. */
  it("keeps the key and read-aloud when the persona is saved, and the persona when the voice is", async () => {
    await saveSpeakerImpl("elevenlabs", "sk_eleven_secret", undefined, file)
    await saveReadAloudImpl(true, file)
    await saveAssistantPersonaImpl(PERSONA, file)
    const after = await readVoiceSettingsImpl(file)
    expect(after.elevenlabsKey).toBe("sk_eleven_secret")
    expect(after.readAloud).toBe(true)

    await saveSpeakerImpl("system", undefined, undefined, file)
    expect((await readVoiceSettingsImpl(file)).persona).toEqual(PERSONA)
  })

  it("a names-only save keeps the chosen system voice", async () => {
    await saveAssistantPersonaImpl(PERSONA, file)
    const { voiceURI: _v, ...namesOnly } = PERSONA
    await saveAssistantPersonaImpl({ ...namesOnly, assistantName: "Friday" }, file)
    expect((await readVoiceSettingsImpl(file)).persona).toEqual({ ...PERSONA, assistantName: "Friday" })
  })

  it("saves the system voice into the persona, and refuses before there is one", async () => {
    expect((await saveSystemVoiceImpl("urn:Daniel", file)).ok).toBe(false)
    await saveAssistantPersonaImpl(PERSONA, file)
    expect(await saveSystemVoiceImpl("urn:Daniel", file)).toEqual({ ok: true })
    expect((await readVoiceSettingsImpl(file)).persona?.voiceURI).toBe("urn:Daniel")
  })
})
