import { beforeEach, describe, expect, it, vi } from "vitest"

const impl = vi.hoisted(() => ({ saveAssistantPersonaImpl: vi.fn() }))
vi.mock("./settings-impl", () => impl)
const revalidatePath = vi.fn()
vi.mock("next/cache", () => ({ revalidatePath: (...a: unknown[]) => revalidatePath(...a) }))

import * as actions from "./voice-actions"
import { saveAssistantPersona } from "./voice-actions"

const persona = { assistantName: "J", userName: "", spokenLanguage: "en-US", replyLanguage: "fr-FR", voiceURI: "" }

beforeEach(() => {
  impl.saveAssistantPersonaImpl.mockReset()
  revalidatePath.mockReset()
})

describe("voice actions", () => {
  it("answers in words instead of throwing when the write fails", async () => {
    impl.saveAssistantPersonaImpl.mockRejectedValue(new Error("EROFS"))
    expect(await saveAssistantPersona(persona)).toEqual({ ok: false, message: "Couldn't save that. Try again." })
  })

  it("refreshes the layout after a names save, and not after a refusal", async () => {
    impl.saveAssistantPersonaImpl.mockResolvedValue({ ok: true, persona })
    expect(await saveAssistantPersona(persona)).toEqual({ ok: true, persona })
    expect(revalidatePath).toHaveBeenCalledWith("/", "layout")

    revalidatePath.mockReset()
    impl.saveAssistantPersonaImpl.mockResolvedValue({ ok: false, message: "no" })
    await saveAssistantPersona(persona)
    expect(revalidatePath).not.toHaveBeenCalled()
  })

  it("a refresh failure does not undo a save", async () => {
    impl.saveAssistantPersonaImpl.mockResolvedValue({ ok: true, persona })
    revalidatePath.mockImplementation(() => {
      throw new Error("no store")
    })
    expect(await saveAssistantPersona(persona)).toEqual({ ok: true, persona })
  })

  // Owner, 2026-12-13: Preferences › Voice was removed, and with it every voice writer a page could call.
  it("offers no read-aloud, speaker, system-voice or ElevenLabs-key writer", () => {
    expect(Object.keys(actions).sort()).toEqual(["saveAssistantPersona"])
  })
})
