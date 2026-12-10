import { NextResponse, type NextRequest } from "next/server"
import { isLoopbackHost } from "@/lib/http/local-request"

/**
 * DNS rebinding guard for EVERYTHING, not just app/api. Server actions check Origin === Host, which a
 * rebound `evil.com` page satisfies (both headers say evil.com), so without this a rebound page could
 * call approveToolAction, saveComposioKey, setBotTool, saveMcpServers... The browser writes Host from
 * the URL it resolved; a rebound page can never make it say a loopback literal. Both shells load
 * `http://127.0.0.1:<port>/`, and `npm run dev` serves on 127.0.0.1 (localhost is accepted too).
 * No matcher: static assets are pinned as well, which costs one regex per request.
 */
export function middleware(request: NextRequest) {
  if (isLoopbackHost(request.headers.get("host"))) return NextResponse.next()
  return new NextResponse("Forbidden", { status: 403, headers: { "Content-Type": "text/plain" } })
}
