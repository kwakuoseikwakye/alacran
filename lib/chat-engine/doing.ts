import type { Step, StepKind } from "./types"

// Path-free so the chat (a client component) can import it; steps.ts needs node:path.

export const TITLE_MAX = 120

export const oneLine = (s: string) => s.replace(/\s+/g, " ").trim()
export const capTitle = (s: string) => (s.length <= TITLE_MAX ? s : `${s.slice(0, TITLE_MAX - 1)}…`)
export const hostOf = (url: string) => {
  try {
    return new URL(url).host
  } catch {
    return oneLine(url)
  }
}

const BASH_DOING: [RegExp, string][] = [
  [/^git (pull)\b/, "Pulling"],
  [/^git fetch\b/, "Fetching"],
  [/^git commit\b/, "Committing"],
  [/^git push\b/, "Pushing"],
  [/^(npm (install|i)|pnpm (install|i|add)|yarn (install|add)|pip3? install|brew install)( |$)|^yarn$/, "Installing"],
  [/^(npm (run )?test|pnpm (run )?test|yarn test|vitest|pytest|jest)\b/, "Running tests"],
  [/^((npm|pnpm) run build|yarn build|next build)\b/, "Building"],
  [/^(ls|find)\b/, "Looking through files"],
  [/^(curl|wget)\b/, "Downloading"],
]

/** "git clone https://x/a/repo.git" -> "Cloning repo"; the last real command of a chain, by prefix. */
export function bashDoing(command: string): string {
  const parts = oneLine(command).split(/&&|;|\|/).map((p) => p.trim()).filter(Boolean)
  // ponytail: splits on ; && | even inside quotes ("git commit -m 'a; b'"); a real shell parser if labels there matter
  const last = parts.reverse().find((p) => !/^cd(\s|$)/.test(p)) ?? oneLine(command)
  const cmd = last.replace(/^(\w+=\S*\s+)+/, "")
  const clone = /^git clone\s/.test(cmd) ? cmd.split(/\s+/).filter((w) => /[/:]/.test(w) && !w.startsWith("-")).pop() : undefined
  if (clone) return capTitle(`Cloning ${clone.replace(/\/+$/, "").split(/[/:]/).pop()?.replace(/\.git$/, "") ?? "repo"}`)
  const cat = /^cat\s+(\S+)/.exec(cmd)
  if (cat) return capTitle(`Reading ${cat[1]}`)
  for (const [re, label] of BASH_DOING) if (re.test(cmd)) return label
  return capTitle(`Running ${cmd}`)
}

/** The step's present-tense label; derived for steps saved before `doing` existed. */
export function doingOf(step: Step): string {
  if (step.doing) return step.doing
  const t = step.target ?? ""
  if (step.kind === "command") return t ? bashDoing(t) : step.title
  const verb: Partial<Record<StepKind, string>> = { read: "Reading", edit: "Editing", create: "Writing", delete: "Deleting", move: "Moving" }
  if (verb[step.kind]) return t ? `${verb[step.kind]} ${t}` : step.title
  if (step.kind === "fetch") return t ? `Opening ${hostOf(t)}` : step.title
  if (step.kind === "agent") return t ? `Running a subagent: ${t}` : "Running a subagent"
  if (step.kind === "skill") return t ? `Using the ${t} skill` : "Using a skill"
  if (step.kind === "plan") return "Planning the steps"
  return step.title
}
