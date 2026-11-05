import { isReadablePath } from "@/lib/os/brain/readable-path"
import { kindOf, readMemoryText } from "@/lib/os/memory-items"
import type { ExecFileFn } from "@/lib/git-commit-file"
import type { SourceChip } from "./thread"

const MAX_CHIPS = 6

function dateOf(path: string, text: string): string | undefined {
  const named = /(?:^|\/)(\d{4}-\d{2}-\d{2})/.exec(path)?.[1]
  if (named) return named
  const front = /^---\n([\s\S]*?)\n---/.exec(text)?.[1] ?? ""
  return /^(?:date|created|updated):\s*["']?(\d{4}-\d{2}-\d{2})/m.exec(front)?.[1]
}

/**
 * A chip for each cited path the read-only viewer can really show: a plain
 * relative path inside the company folder, of a kind the brain shows, and
 * committed — read with the brain viewer's exact git argv, so a chip can never
 * offer a file the viewer then refuses. Anything else gets no chip.
 */
export async function resolveSourceChips(root: string, paths: string[], execFile: ExecFileFn): Promise<SourceChip[]> {
  const wanted = [...new Set(paths)].filter(isReadablePath).slice(0, MAX_CHIPS)
  const chips = await Promise.all(
    wanted.map(async (p): Promise<SourceChip | null> => {
      try {
        const { stdout } = await execFile("git", ["--no-optional-locks", "--literal-pathspecs", "-C", root, "show", `HEAD:./${p}`, "--"])
        const kind = kindOf(p) ?? "note"
        const { title } = readMemoryText(p, kind, stdout)
        const name = kind === "decision" && !/decision/i.test(title) ? `${title} decision` : title
        const date = dateOf(p, stdout)
        return { path: p, name, ...(date ? { date } : {}) }
      } catch {
        return null
      }
    })
  )
  return chips.filter((c): c is SourceChip => c !== null)
}
