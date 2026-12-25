import { describe, it, expect, vi } from "vitest"
import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
globalThis.React = React

vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => React.createElement("a", { href }, children) }))
vi.mock("@/lib/connect/connected-apps-action", () => ({ getChatApps: vi.fn() }))

import { ToolsChip, ToolsLine } from "./tools-line"
import { getChatApps } from "@/lib/connect/connected-apps-action"
import { APPS_IN_CHAT_RULE, TOOLS_IN_CHAT_RULE } from "@/lib/assistant/basics"
import type { ConnectedTool } from "@/lib/tools/connected"

const figma: ConnectedTool = { id: "mcp:figma", kind: "mcp", name: "figma", label: "Figma", readTools: ["x"], inChat: "reads" }
const canva: ConnectedTool = { ...figma, id: "mcp:canva", name: "canva", label: "Canva" }
const github = { id: "github", label: "GitHub" } as const
const render = (p: Partial<React.ComponentProps<typeof ToolsChip>> = {}) => {
  const html = renderToStaticMarkup(<ToolsChip tools={[figma]} granted={["mcp:figma"]} canUseInChat toolsHref="/c/acme/agents#tools" apps={{ apps: [] }} {...p} />)
  const words = (s: string | undefined) => s?.replace(/<[^>]+>/g, "")
  return {
    html,
    chip: words(html.match(/<button[^>]*>(.*?)<\/button>/)?.[1]),
    link: html.match(/<a href="([^"]+)">([^<]+)<\/a>/)?.slice(1),
    sentence: words(html.match(/<p id="[^"]+" class="chat-tools-sentence" hidden="">(.*?)<\/p>/)?.[1]),
  }
}

// Owner, 2026-12-25: "make sure chats are able to see connected apps in apps".
describe("the apps chip under the message box", () => {
  it("names the apps connected on the Apps page together with the online tools switched on", () => {
    const { chip, link, sentence } = render({ apps: { apps: [github] } })
    expect(chip).toBe("Apps: GitHubFigma")
    expect(link).toBeUndefined()
    // An app reached by a command is held to the draft by its instructions only, so the sentence doesn't promise more.
    expect(sentence).toBe(APPS_IN_CHAT_RULE)
    expect(render().sentence).toBe(TOOLS_IN_CHAT_RULE)
  })

  it("the sentence is closed until the chip is tapped, and the chip says what it opens", () => {
    const { html } = render()
    expect(html).toMatch(/aria-expanded="false"/)
    expect(html).toContain(`<p id="${html.match(/aria-controls="([^"]+)"/)![1]}"`)
  })

  it("offers the switch for an online tool that is connected but not on, by name when there is one", () => {
    const one = render({ granted: [] })
    expect(one.chip).toBe("Apps: none")
    expect(one.link).toEqual(["/c/acme/agents#tools", "Switch on Figma"])
    expect(one.sentence).toContain("Connected but not switched on for it: Figma.")
    expect(render({ tools: [figma, canva], granted: [] }).link?.[1]).toBe("Switch on more")
    expect(render({ granted: [], toolsHref: null }).link?.[0]).not.toBe("/c/acme/agents#tools")
  })

  it("nothing connected: none, and where to connect one", () => {
    expect(render({ tools: [], granted: [] })).toMatchObject({ chip: "Apps: none", link: ["/system/connectors", "Connect an app"] })
    // A tool still switched on but no longer connected isn't named.
    expect(render({ tools: [] }).chip).toBe("Apps: none")
  })

  it("says so when the company's Google account isn't signed in here", () => {
    const { chip, link, sentence } = render({ apps: { apps: [github], googleMissing: ["ops@acme.test"] } })
    expect(chip).not.toContain("Google")
    expect(link).toEqual(["/system/connectors", "Sign in to Google"])
    expect(sentence).toContain("ops@acme.test, which isn’t signed in on this computer")
  })

  it("an AI that can't use online tools in a chat still has the apps reached by a command", () => {
    const { chip, link, sentence } = render({ canUseInChat: false, apps: { apps: [github] } })
    expect(chip).toBe("Apps: GitHub")
    expect(link).toBeUndefined()
    expect(sentence).toContain("can use Figma from Terminal only")
  })

  it("doesn't name Notion, which only the company's jobs can read", () => {
    expect(render({ tools: [], apps: { apps: [{ id: "notion", label: "Notion" }] } }).chip).toBe("Apps: none")
  })

  it("claims nothing while it is still asking, and asks only once it is on screen", () => {
    expect(render({ tools: [], apps: undefined })).toMatchObject({ chip: "Apps", link: undefined, sentence: "Checking which apps are connected." })
    renderToStaticMarkup(<ToolsLine companyId="acme" tools={[]} granted={[]} canUseInChat toolsHref={null} />)
    expect(getChatApps).not.toHaveBeenCalled()
  })
})
