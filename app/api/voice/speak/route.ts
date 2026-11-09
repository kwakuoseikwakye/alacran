import { NextResponse } from "next/server"
import { refuseNonLocal } from "@/lib/http/local-request"
import { elevenLabsSpeakImpl } from "@/lib/voice/elevenlabs-tts-impl"

export const dynamic = "force-dynamic"

/** `{ text }` → `audio/mpeg` from the user's own ElevenLabs key. Never logs the text or the key. */
export async function POST(request: Request) {
  const refusal = refuseNonLocal(request)
  if (refusal) return refusal

  const body = (await request.json().catch(() => null)) as { text?: unknown } | null
  const result = await elevenLabsSpeakImpl(body?.text)
  if (!result.ok) return NextResponse.json({ error: result.message }, { status: result.status })
  return new Response(result.audio, { headers: { "Content-Type": "audio/mpeg", "Cache-Control": "no-store" } })
}
