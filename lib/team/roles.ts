import { readFile } from "node:fs/promises"
import path from "node:path"
import { fenceNotice, fenceUntrusted } from "@/lib/company-commands/prefetch/untrusted-fence"
import type { ChecklistItem, LineVerdict, TeamRole } from "./types"

export const ROLE_SKILL_NAME: Record<TeamRole, string> = { plan: "team-planner", build: "team-builder", check: "team-checker" }

export const DEFAULT_INSTRUCTIONS: Record<TeamRole, string> = {
  plan: "You are the planner. Read the company's files before you write anything. Turn the request into a checklist of 3 to 10 lines, each one something a person could check as met or not met. You change nothing: do not edit or create any file and do not run commands that change anything. End your answer with the checklist block.",
  build: "You are the builder. Work from the approved checklist. If some lines are listed as not met, fix those first. Stay inside the company folder. If a step needs a human (money, a promise, deleting data, publishing, access), stop at the gate and say so.",
  check: "You are the checker. You see only the checklist and the files that changed, never the builder's reasoning, so judge only against the checklist. Read the changed files. If the folder has a test command (scripts/verify.py, or a test script in package.json), run it. You change nothing: do not edit or create any file. End your answer with the verdict block.",
}

export const OUTPUT_FORMAT: Record<"plan" | "check", string> = {
  plan: 'End your answer with exactly one block:\n<checklist>{"items":["<one checkable line>","<another>"]}</checklist>',
  check: 'End your answer with exactly one block, with one entry for every checklist id, each once:\n<verdict>{"lines":[{"id":1,"met":true,"evidence":"<one sentence>"}],"tests":{"ran":false,"passed":false,"summary":"<result, or why not run>"}}</verdict>',
}

export async function readRoleInstructions(root: string, role: TeamRole, read: (p: string) => Promise<string> = (p) => readFile(p, "utf8")): Promise<string> {
  try {
    const raw = await read(path.join(root, ".agents", "skills", ROLE_SKILL_NAME[role], "SKILL.md"))
    const body = raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "").trim()
    return body || DEFAULT_INSTRUCTIONS[role]
  } catch {
    return DEFAULT_INSTRUCTIONS[role]
  }
}

export function buildRoleMessage(input: {
  role: TeamRole; instructions: string; nonce: string; request: string
  checklist?: ChecklistItem[]; unmet?: LineVerdict[]; gateNote?: string
  changed?: { paths: string[]; diff: string }
  /** The card the person approved, exactly as shown: the agent's words, so fenced with the rest. */
  approved?: { title: string; draft: string; next: string }
}): string {
  const { role, nonce } = input
  const data: string[] = []
  if (role !== "check") data.push(`Request:\n${input.request}`)
  if (input.checklist?.length) data.push(`Checklist:\n${input.checklist.map((c) => `${c.id}. ${c.text}`).join("\n")}`)
  if (input.unmet?.length) data.push(`Not met last round:\n${input.unmet.map((u) => `${u.id}. ${u.evidence}`).join("\n")}`)
  if (input.approved) data.push(`Approved card:\nTitle: ${input.approved.title}\nDraft:\n${input.approved.draft}\nWhat happens next: ${input.approved.next}`)
  if (input.changed) data.push(`Changed files:\n${input.changed.paths.join("\n")}\n\nDiff:\n${input.changed.diff}`)
  return [
    input.instructions,
    role === "build" ? "" : OUTPUT_FORMAT[role],
    input.gateNote ?? "",
    fenceNotice(nonce, "the request, checklist, changed files and any approved card, written by people or earlier agents."),
    fenceUntrusted(data.join("\n\n"), nonce),
  ].filter(Boolean).join("\n\n")
}
