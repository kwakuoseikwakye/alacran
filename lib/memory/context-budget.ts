import { readFile, realpath } from "node:fs/promises"
import path from "node:path"

export const ALWAYS_LOADED_MAX_LINES = 200
export const ALWAYS_LOADED_MAX_BYTES = 24 * 1024

export type ContextFile = { path: string; lines: number; bytes: number; inParentFolder: boolean }
export type ContextBudget = { files: ContextFile[]; lines: number; bytes: number; over: boolean }

const NAMES = ["CLAUDE.md", "AGENTS.md"]
const defaultFs = {
  readFile: (p: string) => readFile(p, "utf8"),
  realpath: (p: string) => realpath(p),
}

/**
 * What the agent loads before every answer: CLAUDE.md / AGENTS.md in the
 * company folder and every parent up to and including `home`, plus `@path`
 * imports one level deep. Each real file counts once. Missing files are skipped.
 */
export async function measureAlwaysLoaded(
  root: string,
  home: string,
  fs: { readFile: (p: string) => Promise<string>; realpath?: (p: string) => Promise<string> } = defaultFs,
): Promise<ContextBudget> {
  const real = fs.realpath ?? ((p: string) => Promise.resolve(p))
  const safeReal = (p: string) => real(p).catch(() => path.resolve(p))
  const realRoot = await safeReal(root)
  const realHome = await safeReal(home)

  const dirs = [realRoot]
  if (realRoot.startsWith(realHome + path.sep)) {
    for (let d = path.dirname(realRoot); ; d = path.dirname(d)) {
      dirs.push(d)
      if (d === realHome || d === path.dirname(d)) break
    }
  }

  const seen = new Map<string, string>()
  const files: ContextFile[] = []
  const add = async (p: string): Promise<string | null> => {
    let text: string
    try {
      text = await fs.readFile(p)
    } catch {
      return null
    }
    const key = await safeReal(p)
    // Already counted (e.g. reached as an import first): return its text so a
    // top-level file still has its own imports followed, but count it once.
    if (seen.has(key)) return seen.get(key)!
    seen.set(key, text)
    files.push({
      path: key,
      lines: text.split("\n").length - (text.endsWith("\n") ? 1 : 0),
      bytes: Buffer.byteLength(text),
      inParentFolder: path.dirname(key) !== realRoot && !path.dirname(key).startsWith(realRoot + path.sep),
    })
    return text
  }

  for (const dir of dirs) {
    for (const name of NAMES) {
      const file = path.join(dir, name)
      const text = await add(file)
      if (text === null) continue
      // ponytail: only whole-line `@path` imports are followed (no inline or `~/` forms), one level deep.
      for (const line of text.split("\n")) {
        const m = /^@(\S+)$/.exec(line.trim())
        if (m) await add(path.resolve(dir, m[1]))
      }
    }
  }

  const lines = files.reduce((n, f) => n + f.lines, 0)
  const bytes = files.reduce((n, f) => n + f.bytes, 0)
  return { files, lines, bytes, over: lines > ALWAYS_LOADED_MAX_LINES || bytes > ALWAYS_LOADED_MAX_BYTES }
}
