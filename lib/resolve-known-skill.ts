import { realpath, stat } from "node:fs/promises"
import path from "node:path"
import { resolveWithinAgentRoot } from "./path-guard"
import { getEffectiveAgents, getEffectiveSkillAdapters } from "./get-effective-agents"
import { getAllSkills } from "./get-all-skills"
import { isAppManagedSkillPath } from "./vendored-skills"
import { SAFE_NAME } from "./skills/sync-agent-skills"

export type ResolveKnownSkillResult =
  | { ok: true; realPath: string; agentRootPath: string }
  | { ok: false; reason: "outside-root" | "not-a-known-skill" }

export async function resolveKnownSkillPath(filePath: string): Promise<ResolveKnownSkillResult> {
  const guard = await resolveWithinAgentRoot(filePath)
  if (!guard) {
    return { ok: false, reason: "outside-root" }
  }

  const [agents, skillAdapters] = await Promise.all([getEffectiveAgents(), getEffectiveSkillAdapters()])
  const results = await getAllSkills(agents, skillAdapters)
  const allEntryPaths = results.flatMap((r) => r.entries.map((entry) => entry.path))
  // Entry paths come from scanning the (unresolved) configured agent root, while
  // guard.realPath has been through realpath() (see path-guard.ts). On macOS,
  // os.tmpdir()-based roots traverse the /var -> /private/var symlink, so the two
  // must be compared after both are realpath()-resolved, not by raw string equality.
  const resolvedEntryPaths = await Promise.all(
    allEntryPaths.map(async (entryPath) => {
      try {
        return await realpath(entryPath)
      } catch {
        return null
      }
    })
  )
  const isKnownSkill = resolvedEntryPaths.some((resolved) => resolved === guard.realPath)
  if (!isKnownSkill) {
    return { ok: false, reason: "not-a-known-skill" }
  }

  return { ok: true, realPath: guard.realPath, agentRootPath: guard.agentRootPath }
}

/** Said wherever a write into an app-shipped skill is refused, so every screen says the same thing. */
export const APP_MANAGED_MESSAGE =
  "This skill is kept up to date by Alacrán, so it can't be changed here. Use Make my own copy to get one you can edit."

/**
 * Where a real path sits in the company's shared skills folder: `segs` are its segments after
 * `.agents/skills` (empty for that folder itself), or null when it is outside it. `.agents` itself counts
 * as touching the folder too (`segs` null, `touches` true), because moving or deleting it moves or
 * deletes every skill; so does any folder inside the company that holds the real `.agents` or skills folder. Both arguments must be realpath'd, as path-guard's are, and so is the base:
 * `.agents` or `.agents/skills` may itself be a link, and a path reached through it is still in the
 * skills folder.
 */
export async function skillSegments(realRoot: string, realPath: string): Promise<{ segs: string[] | null; touches: boolean }> {
  const agents = path.join(realRoot, ".agents")
  const realAgents = await realpath(agents).catch(() => agents)
  const realSkills = await realpath(path.join(agents, "skills")).catch(() => path.join(realAgents, "skills"))
  const rel = path.relative(realSkills, realPath)
  if (rel === "") return { segs: [], touches: true }
  if (rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel)) return { segs: rel.split(path.sep), touches: true }
  // An ancestor of the real `.agents` or skills folder (one reached through a link, say `.agents` -> vault/agents)
  // holds every skill too: moving or deleting it is moving or deleting them all. The root itself is never one.
  const holds = realPath !== realRoot && [realAgents, realSkills].some((p) => p.startsWith(realPath + path.sep))
  return { segs: null, touches: realPath === realAgents || realPath === agents || holds }
}

/** True when `<realRoot>/.agents/skills/<name>` is a skill: its folder holds a SKILL.md file. */
export async function isSkillFolder(realRoot: string, name: string): Promise<boolean> {
  if (!SAFE_NAME.test(name)) return false
  const st = await stat(path.join(realRoot, ".agents", "skills", name, "SKILL.md")).catch(() => null)
  return st?.isFile() ?? false
}

/**
 * Any existing FILE inside one of the company's own skills (`.agents/skills/<skill>/...`, where that
 * folder holds a SKILL.md), by its real path. Null for anything else, including a link that leads out of
 * the skill. The write gate's widening; reads keep using resolveKnownSkillPath.
 */
export async function resolveSkillPlace(filePath: string): Promise<{ ok: true; realPath: string; agentRootPath: string } | null> {
  const guard = await resolveWithinAgentRoot(filePath)
  if (!guard) return null
  const { segs } = await skillSegments(guard.agentRootPath, guard.realPath)
  if (!segs || segs.length < 2 || !(await isSkillFolder(guard.agentRootPath, segs[0]))) return null
  const st = await stat(guard.realPath).catch(() => null)
  return st?.isFile() ? { ok: true, realPath: guard.realPath, agentRootPath: guard.agentRootPath } : null
}

export type ResolveWritableSkillResult = ResolveKnownSkillResult | { ok: false; reason: "app-managed" }

/**
 * The write-side gate. Everything resolveKnownSkillPath checks, plus: a skill the
 * app installed and keeps updated cannot be written, because the next update
 * replaces the vendored tree wholesale and would destroy the edit.
 *
 * READS deliberately keep using resolveKnownSkillPath — viewing the content and
 * the history of an app-managed skill is fine, and useful. Any new WRITER should
 * reach for this function; that is why it has the more specific name.
 */
export async function resolveWritableSkillPath(filePath: string): Promise<ResolveWritableSkillResult> {
  // Any file inside one of the company's own skills, not only its SKILL.md; everything else as before.
  const resolved = (await resolveSkillPlace(filePath)) ?? (await resolveKnownSkillPath(filePath))
  if (!resolved.ok) return resolved
  if (await isAppManagedSkillPath(resolved.agentRootPath, resolved.realPath)) {
    return { ok: false, reason: "app-managed" }
  }
  return resolved
}
