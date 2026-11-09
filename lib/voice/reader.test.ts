import { describe, it, expect, vi, beforeEach } from "vitest"

let reader: typeof import("./reader")

beforeEach(async () => {
  // The "said once" note is per page, so each test gets a fresh module.
  vi.resetModules()
  reader = await import("./reader")
})

function deps(over: Partial<import("./reader").ReaderDeps> = {}) {
  const spoken: string[] = []
  const stops = { system: vi.fn(), audio: vi.fn() }
  const d: import("./reader").ReaderDeps = {
    fetch: vi.fn<typeof fetch>().mockResolvedValue(new Response(new Uint8Array([1]), { status: 200 })),
    system: (text) => () => {
      spoken.push(text)
      return stops.system
    },
    audio: vi.fn(async () => () => stops.audio),
    ...over,
  }
  return { d, spoken, stops }
}

describe("replyToRead", () => {
  const ok = { status: "finished" as const, text: "Here is **the** plan." }

  it("reads a finished answer as plain text", () => {
    expect(reader.replyToRead(ok, true)).toBe("Here is the plan.")
  })

  it("reads nothing when read-aloud is off", () => {
    expect(reader.replyToRead(ok, false)).toBeNull()
  })

  it("never reads a failed or stopped answer", () => {
    expect(reader.replyToRead({ status: "failed", text: "partial" }, true)).toBeNull()
    expect(reader.replyToRead({ status: "stopped", text: "partial" }, true)).toBeNull()
    expect(
      reader.replyToRead({ status: "finished", text: "x", failure: { kind: "unknown", message: "m" } as never }, true)
    ).toBeNull()
  })
})

describe("readAloud", () => {
  it("system speaker speaks with this Mac's voice and never calls the route", async () => {
    const { d, spoken } = deps()
    expect(await reader.readAloud("hi", { speaker: "system", language: "en-US" }, d)).toBeNull()
    expect(spoken).toEqual(["hi"])
    expect(d.fetch).not.toHaveBeenCalled()
    expect(reader.isReading()).toBe(true)
  })

  it("ElevenLabs plays the route's audio", async () => {
    const { d, spoken } = deps()
    expect(await reader.readAloud("hi", { speaker: "elevenlabs", language: "en-US" }, d)).toBeNull()
    expect(d.audio).toHaveBeenCalledTimes(1)
    expect(spoken).toEqual([])
    const [url, init] = (d.fetch as ReturnType<typeof vi.fn>).mock.calls[0]
    expect(url).toBe("/api/voice/speak")
    expect(JSON.parse(init.body)).toEqual({ text: "hi" })
  })

  it("falls back to the system voice when the route fails, with the note once", async () => {
    const { d, spoken } = deps({ fetch: vi.fn<typeof fetch>().mockResolvedValue(new Response("{}", { status: 502 })) })
    expect(await reader.readAloud("one", { speaker: "elevenlabs", language: "en-US" }, d)).toBe(reader.READ_FALLBACK_NOTE)
    expect(await reader.readAloud("two", { speaker: "elevenlabs", language: "en-US" }, d)).toBeNull()
    expect(spoken).toEqual(["one", "two"])
  })

  it("falls back on a network error too", async () => {
    const { d, spoken } = deps({ fetch: vi.fn<typeof fetch>().mockRejectedValue(new TypeError("offline")) })
    expect(await reader.readAloud("hi", { speaker: "elevenlabs", language: "en-US" }, d)).toBe(reader.READ_FALLBACK_NOTE)
    expect(spoken).toEqual(["hi"])
  })

  it("a refused key gets its own note", async () => {
    const { d, spoken } = deps({ fetch: vi.fn<typeof fetch>().mockResolvedValue(new Response("{}", { status: 401 })) })
    expect(await reader.readAloud("hi", { speaker: "elevenlabs", language: "en-US" }, d)).toBe(reader.READ_REFUSED_NOTE)
    expect(spoken).toEqual(["hi"])
  })

  it("stopReading stops the audio and clears the reading state", async () => {
    const { d, stops } = deps()
    const seen = vi.fn()
    reader.subscribeReading(seen)
    await reader.readAloud("hi", { speaker: "elevenlabs", language: "en-US" }, d)
    reader.stopReading()
    expect(stops.audio).toHaveBeenCalledTimes(1)
    expect(reader.isReading()).toBe(false)
    expect(seen).toHaveBeenCalled()
  })

  it("stopping while the route is still answering plays nothing", async () => {
    let answer!: (r: Response) => void
    const { d, spoken } = deps({ fetch: vi.fn<typeof fetch>(() => new Promise<Response>((r) => (answer = r))) })
    const pending = reader.readAloud("hi", { speaker: "elevenlabs", language: "en-US" }, d)
    expect(reader.isReading()).toBe(true)
    reader.stopReading()
    answer(new Response(new Uint8Array([1]), { status: 200 }))
    expect(await pending).toBeNull()
    expect(d.audio).not.toHaveBeenCalled()
    expect(spoken).toEqual([])
    expect(reader.isReading()).toBe(false)
  })

  it("a new reading stops the previous one", async () => {
    const { d, stops } = deps()
    await reader.readAloud("one", { speaker: "system", language: "en-US" }, d)
    await reader.readAloud("two", { speaker: "system", language: "en-US" }, d)
    expect(stops.system).toHaveBeenCalledTimes(1)
  })
})
