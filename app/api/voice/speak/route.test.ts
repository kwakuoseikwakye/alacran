import { describe, it, expect, beforeEach, vi } from "vitest"
import type { VoiceSettings } from "@/lib/voice/settings-impl"

// Settings and the network both stand in; no test reaches ElevenLabs or voice.json.
const KEY = "sk_secret_key_123456"
let settings: VoiceSettings = { readAloud: true, speaker: "elevenlabs", elevenlabsKey: KEY }
const upstream = vi.fn<typeof fetch>()
vi.mock("@/lib/voice/settings-impl", () => ({ readVoiceSettingsImpl: async () => settings }))
vi.stubGlobal("fetch", upstream)

const { POST, ...rest } = await import("./route")
const { elevenLabsSpeakImpl, TTS_REFUSED_KEY, TTS_NO_ANSWER } = await import("@/lib/voice/elevenlabs-tts-impl")

function post(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request("http://127.0.0.1:4319/api/voice/speak", {
    method: "POST",
    headers: { host: "127.0.0.1:4319", origin: "http://127.0.0.1:4319", "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  })
}

const audio = () => new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { "content-type": "audio/mpeg" } })

describe("POST /api/voice/speak", () => {
  beforeEach(() => {
    upstream.mockReset()
    settings = { readAloud: true, speaker: "elevenlabs", elevenlabsKey: KEY }
  })

  it("exports only POST", () => {
    expect(Object.keys(rest).filter((k) => k !== "dynamic")).toEqual([])
    expect(rest).toHaveProperty("dynamic", "force-dynamic")
  })

  it("refuses a cross-origin post", async () => {
    const res = await POST(post({ text: "hi" }, { origin: "http://evil.example" }))
    expect(res.status).toBe(403)
    expect(upstream).not.toHaveBeenCalled()
  })

  it("refuses a non-JSON post", async () => {
    const res = await POST(post("text=hi", { "content-type": "text/plain" }))
    expect(res.status).toBe(415)
    expect(upstream).not.toHaveBeenCalled()
  })

  it("refuses text over 4000 characters", async () => {
    const res = await POST(post({ text: "a".repeat(4001) }))
    expect(res.status).toBe(413)
    expect(upstream).not.toHaveBeenCalled()
  })

  it("refuses empty text", async () => {
    expect((await POST(post({ text: "  " }))).status).toBe(400)
    expect((await POST(post({}))).status).toBe(400)
    expect(upstream).not.toHaveBeenCalled()
  })

  it("refuses with a plain JSON error when no key is saved", async () => {
    settings = { readAloud: true, speaker: "system" }
    const res = await POST(post({ text: "hi" }))
    expect(res.status).toBe(409)
    expect(res.headers.get("content-type")).toContain("application/json")
    expect(await res.json()).toEqual({ error: "No ElevenLabs key is saved." })
    expect(upstream).not.toHaveBeenCalled()
  })

  it("refuses when the chosen voice is this Mac's, even with a key saved", async () => {
    settings = { readAloud: true, speaker: "system", elevenlabsKey: KEY }
    const res = await POST(post({ text: "hi" }))
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: "ElevenLabs isn't the chosen voice." })
    expect(upstream).not.toHaveBeenCalled()
  })

  it("streams audio/mpeg on success, calling ElevenLabs with the key in the header only", async () => {
    upstream.mockResolvedValue(audio())
    settings = { ...settings, elevenlabsVoiceId: "abc123" }
    const res = await POST(post({ text: "Hello there." }))
    expect(res.status).toBe(200)
    expect(res.headers.get("content-type")).toBe("audio/mpeg")
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]))
    const [url, init] = upstream.mock.calls[0]
    expect(url).toBe("https://api.elevenlabs.io/v1/text-to-speech/abc123")
    expect((init!.headers as Record<string, string>)["xi-api-key"]).toBe(KEY)
    expect(JSON.parse(init!.body as string)).toEqual({ text: "Hello there.", model_id: "eleven_multilingual_v2" })
  })

  it("uses the default voice when none is chosen", async () => {
    upstream.mockResolvedValue(audio())
    await POST(post({ text: "hi" }))
    expect(upstream.mock.calls[0][0]).toBe("https://api.elevenlabs.io/v1/text-to-speech/21m00Tcm4TlvDqnzLvMs")
  })

  it("keeps a refused key (401) distinct from every other failure", async () => {
    upstream.mockResolvedValue(new Response(`{"detail":"invalid key ${KEY}"}`, { status: 401 }))
    const refused = await POST(post({ text: "hi" }))
    expect(refused.status).toBe(401)
    expect(await refused.json()).toEqual({ error: TTS_REFUSED_KEY })

    upstream.mockResolvedValue(new Response("quota", { status: 403 }))
    const other = await POST(post({ text: "hi" }))
    expect(other.status).toBe(502)
    expect(await other.json()).toEqual({ error: TTS_NO_ANSWER })
    expect(TTS_REFUSED_KEY).not.toBe(TTS_NO_ANSWER)
  })

  it("never puts the key in a response, even when the network error quotes it", async () => {
    upstream.mockRejectedValue(new Error(`connect failed with xi-api-key ${KEY}`))
    const res = await POST(post({ text: "hi" }))
    expect(res.status).toBe(502)
    expect(await res.text()).not.toContain(KEY)
  })

  it("the impl never throws a message carrying the key", async () => {
    const throwing = vi.fn<typeof fetch>().mockRejectedValue(new Error(KEY))
    const result = await elevenLabsSpeakImpl("hi", throwing, async () => settings)
    expect(JSON.stringify(result)).not.toContain(KEY)
  })
})
