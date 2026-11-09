import { beforeEach, describe, expect, it, vi } from "vitest"

const impl = vi.hoisted(() => ({
  saveReadAloudImpl: vi.fn(),
  saveSpeakerImpl: vi.fn(),
  removeElevenLabsKeyImpl: vi.fn(),
  saveSystemVoiceImpl: vi.fn(),
  saveAssistantPersonaImpl: vi.fn(),
}))
vi.mock("./settings-impl", () => impl)
const revalidatePath = vi.fn()
vi.mock("next/cache", () => ({ revalidatePath: (...a: unknown[]) => revalidatePath(...a) }))

import { removeElevenLabsKey, saveAssistantPersona, saveReadAloud, saveSpeaker, saveSystemVoice } from "./voice-actions"

beforeEach(() => {
  for (const fn of Object.values(impl)) fn.mockReset()
  revalidatePath.mockReset()
})

describe("voice actions", () => {
  it("answer in words instead of throwing when the write fails", async () => {
    for (const fn of Object.values(impl)) fn.mockRejectedValue(new Error("EROFS"))
    const failed = { ok: false, message: "Couldn't save that. Try again." }
    expect(await saveReadAloud(true)).toEqual(failed)
    expect(await saveSpeaker("system")).toEqual(failed)
    expect(await saveSystemVoice("urn:x")).toEqual(failed)
    expect(await removeElevenLabsKey()).toEqual(failed)
    expect(await saveAssistantPersona({ assistantName: "J", userName: "", spokenLanguage: "en-US", replyLanguage: "en-US" })).toEqual(failed)
  })

  it("only a real true turns read-aloud on", async () => {
    impl.saveReadAloudImpl.mockResolvedValue({ ok: true })
    await saveReadAloud("yes" as unknown as boolean)
    expect(impl.saveReadAloudImpl).toHaveBeenCalledWith(false)
  })

  it("drops a non-string key or voice id rather than passing it on", async () => {
    impl.saveSpeakerImpl.mockResolvedValue({ ok: true })
    await saveSpeaker("elevenlabs", 42 as unknown as string, {} as unknown as string)
    expect(impl.saveSpeakerImpl).toHaveBeenCalledWith("elevenlabs", undefined, undefined)
  })

  it("refreshes the layout after a names save, so Preferences › Voice follows the new reply language", async () => {
    const persona = { assistantName: "J", userName: "", spokenLanguage: "en-US", replyLanguage: "fr-FR", voiceURI: "" }
    impl.saveAssistantPersonaImpl.mockResolvedValue({ ok: true, persona })
    expect(await saveAssistantPersona(persona)).toEqual({ ok: true, persona })
    expect(revalidatePath).toHaveBeenCalledWith("/", "layout")

    revalidatePath.mockReset()
    impl.saveAssistantPersonaImpl.mockResolvedValue({ ok: false, message: "no" })
    await saveAssistantPersona(persona)
    expect(revalidatePath).not.toHaveBeenCalled()
  })

  it("refreshes the layout after a save, and a refresh failure does not undo it", async () => {
    impl.saveReadAloudImpl.mockResolvedValue({ ok: true })
    revalidatePath.mockImplementation(() => {
      throw new Error("no store")
    })
    expect(await saveReadAloud(true)).toEqual({ ok: true })
    expect(revalidatePath).toHaveBeenCalledWith("/", "layout")
  })
})
