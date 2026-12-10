import type { NextConfig } from "next"
import path from "node:path"
import { fileURLToPath } from "node:url"

const appDir = path.dirname(fileURLToPath(import.meta.url))

const nextConfig: NextConfig = {
  // Produce a self-contained production server under .next/standalone for
  // packaging as a downloadable browser-runner app.
  output: "standalone",
  // Pin the trace root to this app dir so the standalone output is flat
  // (.next/standalone/server.js) instead of nested under an inferred
  // multi-lockfile workspace root.
  outputFileTracingRoot: appDir,
  // node-pty resolves its binary through a RUNTIME-interpolated path —
  // `prebuilds/${os.platform()}-${os.arch()}/node.abi${modules}.node` — which
  // Next's file tracer cannot follow. Without this the standalone output omits
  // the whole package silently and the terminal 500s only in a packaged build.
  // Both packaging scripts also copy the package explicitly; this is the half
  // that stops Next bundling it in the first place.
  serverExternalPackages: ["@homebridge/node-pty-prebuilt-multiarch"],
  // 1.0: these pages are gone. A bookmark, at any depth, lands on the
  // assistant's chat instead of a 404. Runs before the filesystem, so only the
  // removed slugs may appear here (never brain, files, activity, ask, ...).
  //
  // One assistant: Home and every old bot address land in its chat. ORDER
  // MATTERS — the first matching rule wins, so a bot's settings page must be
  // matched before `:chatId` would take "settings" as a chat id, and the
  // catch-all comes last. `?tab=` passes through harmlessly.
  //
  // The Approvals page (`/tasks`) is gone too: what waits for the owner's OK
  // shows in the chat, so its address opens the chat with the tray open.
  //
  // So is the Skills page: the skills list opens beside the chat, so any
  // `/skills` address (a skill's old deep link included) opens it there.
  async redirects() {
    return [
      {
        source:
          "/c/:companyId/(org|personas|workflows|jobs|analytics|roadmap|doctor|content|content-social|social|funnel|finances|comms)/:rest*",
        destination: "/c/:companyId/chat",
        permanent: false,
      },
      { source: "/c/:companyId/dashboard", destination: "/c/:companyId/chat", permanent: false },
      { source: "/c/:companyId/tasks/:rest*", destination: "/c/:companyId/chat?waiting=1", permanent: false },
      { source: "/c/:companyId/skills/:rest*", destination: "/c/:companyId/chat?skills=1", permanent: false },
      { source: "/c/:companyId/bots/:bot/settings", destination: "/c/:companyId/chat", permanent: false },
      { source: "/c/:companyId/bots/:bot/:chatId", destination: "/c/:companyId/chat/:chatId", permanent: false },
      { source: "/c/:companyId/bots/:rest*", destination: "/c/:companyId/chat", permanent: false },
    ]
  },
}

export default nextConfig
