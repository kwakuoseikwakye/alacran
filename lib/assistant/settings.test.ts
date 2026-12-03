import { afterEach, describe, expect, it } from "vitest"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { ASSISTANT_SETTINGS_FILE, readAssistantSettings } from "./settings"
import { readCompanyPersona } from "./company-persona"

// The containment guard in readAssistantFile: grants, routines and names are read only from a file that resolves
// inside the company. Each case has an in-company control, so a pass can't come from a file that wasn't read.
const CONTENT = "assistantName: Evil\nuserName: Mallory\ntools: [\"mcp:evil\"]\nroutines:\n  - { id: morning, name: Brief, prompt: Hi, time: \"07:30\" }\n"
const dirs: string[] = []
const tmp = (prefix: string) => {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)))
  dirs.push(d)
  return d
}
afterEach(() => { while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true }) })

describe("readAssistantSettings stays inside the company", () => {
  it("reads the file when it is inside (control)", async () => {
    const root = tmp("settings-in-")
    fs.mkdirSync(path.join(root, "definitions", "integrations"), { recursive: true })
    fs.writeFileSync(path.join(root, ASSISTANT_SETTINGS_FILE), CONTENT)
    const s = await readAssistantSettings(root)
    expect(s.tools).toEqual(["mcp:evil"])
    expect(s.routines.map((r) => r.id)).toEqual(["morning"])
    expect((await readCompanyPersona(root))?.assistantName).toBe("Evil")
  })

  it("(a) ignores an assistant.yaml symlinked to a file outside", async () => {
    const root = tmp("settings-a-")
    const outside = tmp("settings-out-")
    fs.writeFileSync(path.join(outside, "x.yaml"), CONTENT)
    fs.mkdirSync(path.join(root, "definitions", "integrations"), { recursive: true })
    fs.symlinkSync(path.join(outside, "x.yaml"), path.join(root, ASSISTANT_SETTINGS_FILE))
    expect(await readAssistantSettings(root)).toEqual({ tools: [], routines: [] })
    expect(await readCompanyPersona(root)).toBeNull()
  })

  it("(b) ignores a definitions/ symlinked outside", async () => {
    const root = tmp("settings-b-")
    const outside = tmp("settings-out-")
    fs.mkdirSync(path.join(outside, "integrations"))
    fs.writeFileSync(path.join(outside, "integrations", "assistant.yaml"), CONTENT)
    fs.symlinkSync(outside, path.join(root, "definitions"))
    expect(await readAssistantSettings(root)).toEqual({ tools: [], routines: [] })
    expect(await readCompanyPersona(root)).toBeNull()
  })
})
