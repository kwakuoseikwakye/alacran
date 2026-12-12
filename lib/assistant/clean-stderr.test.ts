import { describe, it, expect } from "vitest"
import { chatFailure, classifyAssistantFailure, cleanAssistantStderr, explainAssistantFailure, parseResetTime, resetLabel } from "./clean-stderr"

describe("cleanAssistantStderr", () => {
  it("returns empty string for empty input", () => {
    expect(cleanAssistantStderr("")).toBe("")
    expect(cleanAssistantStderr("   \n\n  ")).toBe("")
  })

  it("filters out 'Reading additional input from stdin...'", () => {
    const raw = `Reading additional input from stdin...
Not inside a trusted directory and --skip-git-repo-check was not specified.`
    expect(cleanAssistantStderr(raw)).toBe(
      "Not inside a trusted directory and --skip-git-repo-check was not specified."
    )
  })

  it("filters out Codex startup banners, metadata headers, and hook debug lines", () => {
    const raw = `Reading additional input from stdin...
OpenAI Codex v0.147.0
--------
workdir: /private/tmp/assistant-workspace-test
model: gpt-5.6-terra
provider: openai
approval: never
sandbox: workspace-write [workdir, /tmp, $TMPDIR]
reasoning effort: low
reasoning summaries: none
session id: 01a0c3d2-f794-7211-aabf-25f8a7bb188a
--------
user
hi
hook: SessionStart
hook: SessionStart Completed
hook: UserPromptSubmit
hook: UserPromptSubmit Completed
codex
Hi! What can I help you with?
hook: Stop
hook: Stop Completed
tokens used
17,336`
    // Since this is just benign banner/session noise with no real error, all noise is stripped
    expect(cleanAssistantStderr(raw)).toBe("Hi! What can I help you with?")
  })

  it("preserves genuine error messages even if surrounded by noise", () => {
    const raw = `Reading additional input from stdin...
OpenAI Codex v0.147.0
--------
workdir: /foo
model: gpt-5.6-terra
2026-09-21T11:56:17.826575Z ERROR codex_models_manager::manager: failed to load models cache: missing field
Error: Rate limit exceeded for organization
tokens used
123`
    expect(cleanAssistantStderr(raw)).toBe("Error: Rate limit exceeded for organization")
  })
})

describe("explainAssistantFailure", () => {
  const name = "Claude Code"

  it("says the AI isn't installed instead of a raw spawn error", () => {
    expect(explainAssistantFailure("spawn claude ENOENT", name)).toBe(
      "Claude Code isn't installed on this computer yet. Install it from Connected tools, then ask again."
    )
  })

  it("asks the user to sign in when the CLI is signed out", () => {
    expect(explainAssistantFailure("Invalid API key · Please run /login", name)).toMatch(/needs you to sign in/)
  })

  it("names a usage limit as a limit, not an error", () => {
    expect(explainAssistantFailure("Claude AI usage limit reached|1790000000", name)).toMatch(/usage limit/)
  })

  it("points at the connection when the network is down", () => {
    expect(explainAssistantFailure("getaddrinfo ENOTFOUND api.anthropic.com", name)).toMatch(/internet connection/)
  })

  it("replaces a bare exit code with a sentence", () => {
    expect(explainAssistantFailure("Process exited with code 1", name)).toMatch(/stopped before answering/)
  })

  it("leaves a message it doesn't recognise alone", () => {
    expect(explainAssistantFailure("Error: Rate limit exceeded for organization", name)).toMatch(/usage limit/)
    expect(explainAssistantFailure("The file was too large to read.", name)).toBe("The file was too large to read.")
  })
})

describe("classifyAssistantFailure (AC32, AC33)", () => {
  // Local wall-clock times, built in this machine's own time zone so the test holds anywhere.
  const now = new Date(2026, 10, 5, 13, 40)
  const label = "Claude Code"

  it("names each failure the chat has a button for, with the raw text only in the detail", () => {
    const cases: Array<[string, string]> = [
      ["spawn claude ENOENT", "not-installed"],
      ["Invalid API key · Please run /login", "signed-out"],
      ["Claude AI usage limit reached|1762380000", "out-of-usage"],
      ["5-hour limit reached ∙ resets 3pm", "out-of-usage"],
      ["Process exited with code 1", "stopped"],
      ["", "stopped"],
      ["TypeError: Cannot read properties of undefined (reading 'x')\n    at run (/app/x.js:1:1)", "other"],
    ]
    for (const [raw, kind] of cases) {
      const f = classifyAssistantFailure(raw, label, now)
      expect(f.kind, raw).toBe(kind)
      expect(f.message).toContain(label)
      expect(f.message).not.toMatch(/ENOENT|login|\b\d{3}\b|at run|TypeError|Process exited|\|/)
      if (raw.trim()) expect(f.detail).toBe(raw.trim())
    }
  })

  it("reads the reset time from the AI's own output and offers it, never guessing one", () => {
    const at = classifyAssistantFailure("5-hour limit reached ∙ resets 3pm", label, now)
    expect(at).toMatchObject({ kind: "out-of-usage", resetLabel: "3:00 pm" })
    expect(at.message).toBe("You've used this session's Claude Code allowance. It resets at 3:00 pm. Your message is kept, and I'll send it then if you like.")
    const none = classifyAssistantFailure("Claude AI usage limit reached", label, now)
    expect(none.resetAt).toBeUndefined()
    expect(none.message).toBe("You've used this session's Claude Code allowance. Your message is kept.")
  })

  it("says nothing saved is affected when the AI is signed out", () => {
    expect(classifyAssistantFailure("Not logged in", "Kiro", now).message).toBe(
      "Kiro isn't signed in on this computer any more, so I can't think right now. Nothing you've saved is affected."
    )
  })

  it("keeps the dock's own sentences exactly as they were", () => {
    expect(explainAssistantFailure("5-hour limit reached ∙ resets 3pm", label)).toBe("5-hour limit reached ∙ resets 3pm")
  })
})

describe("parseResetTime", () => {
  const now = new Date(2026, 10, 5, 13, 40)
  const at = (h: number, m = 0, dayOffset = 0) => new Date(2026, 10, 5 + dayOffset, h, m).getTime()

  it("takes the next occurrence of a clock time in every written form", () => {
    expect(parseResetTime("resets 3pm", now)?.getTime()).toBe(at(15))
    expect(parseResetTime("resets at 3:30 pm", now)?.getTime()).toBe(at(15, 30))
    expect(parseResetTime("resets at 15:00", now)?.getTime()).toBe(at(15))
    expect(parseResetTime("resets 9am", now)?.getTime()).toBe(at(9, 0, 1))
  })

  it("reads an epoch and an ISO timestamp", () => {
    const soon = new Date(now.getTime() + 3_600_000)
    expect(parseResetTime(`usage limit reached|${Math.floor(soon.getTime() / 1000)}`, now)?.getTime()).toBe(Math.floor(soon.getTime() / 1000) * 1000)
    expect(parseResetTime(`retry after ${soon.toISOString()}`, now)?.toISOString()).toBe(soon.toISOString())
  })

  it("drops a time in the past, one more than eight days out, and an ambiguous bare number", () => {
    expect(parseResetTime(`limit reached|${Math.floor(now.getTime() / 1000) - 60}`, now)).toBeNull()
    expect(parseResetTime(new Date(now.getTime() + 9 * 86_400_000).toISOString(), now)).toBeNull()
    expect(parseResetTime("resets 3 hours from now", now)).toBeNull()
    expect(parseResetTime("usage limit reached", now)).toBeNull()
  })

  it("labels a reset today, tomorrow or later in plain words", () => {
    expect(resetLabel(new Date(2026, 10, 5, 15), now)).toBe("3:00 pm")
    expect(resetLabel(new Date(2026, 10, 6, 9, 5), now)).toBe("9:05 am tomorrow")
    expect(resetLabel(new Date(2026, 10, 9, 0, 0), now)).toBe("12:00 am on 9 Nov")
  })
})

describe("chatFailure wording", () => {
  it("has a sentence for the failures the engine decides itself", () => {
    expect(chatFailure("timed-out", "Kiro").message).toBe("That didn't go through. Kiro took too long, so I stopped it. Your message is still here.")
    expect(chatFailure("unsupported", "Kimi Code").message).toBe("Kimi Code can't answer in the chat yet. Your message is still here.")
    expect(chatFailure("not-installed", "Codex CLI").message).toBe("Codex CLI isn't installed on this computer yet, so I can't think right now. Your message is still here.")
  })
})

describe("classifyAssistantFailure: Auto that couldn't run (2026-12-12, AC14)", () => {
  it.each([
    "error: option '--permission-mode <mode>' argument 'auto' is invalid. Allowed choices are default, acceptEdits, plan, bypassPermissions.",
    "Claude Code didn't start in auto mode (--permission-mode auto), so it stopped before doing anything.",
    "Agent aborted: too many classifier denials in headless mode",
  ])("%s is one plain sentence naming Ask, with the raw text in details", (raw) => {
    const f = classifyAssistantFailure(raw, "Claude Code", new Date(), { atAuto: true })
    expect(f.kind).toBe("other")
    expect(f.message).toBe("Claude Code couldn't work at Auto here, so it stopped. Switch to Ask to approve each step yourself.")
    expect(f.detail).toBe(raw)
  })

  it("a turn at Ask never gets the Auto sentence, whatever the error says", () => {
    const f = classifyAssistantFailure("Unknown flag near --permission-mode in auto mode", "Claude Code", new Date())
    expect(f.message).not.toContain("Auto")
  })
})
