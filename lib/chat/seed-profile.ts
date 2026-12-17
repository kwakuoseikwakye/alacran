import type { EnabledSkill } from "@/lib/assistant/skills"
import type { SeedProfile } from "@/lib/chat-engine/seed"
import { getCompanyDepartmentsDetailed } from "@/lib/os/departments/registry"
import type { ChatMeta } from "./meta"
import { isSetUp } from "./profile"

/** What a chat's agent is told of its setup; a focus whose department or skill is gone is left out. */
export function profileForSeed(meta: ChatMeta, root: string, skills: EnabledSkill[]): SeedProfile | undefined {
  if (!isSetUp(meta)) return undefined
  const { focus } = meta
  let resolved: SeedProfile["focus"]
  if (focus?.kind === "skill") {
    const skill = skills.find((s) => s.name === focus.id)
    if (skill) resolved = { kind: "skill", name: skill.name, path: skill.path }
  } else if (focus) {
    const dept = getCompanyDepartmentsDetailed(root).departments.find((d) => d.slug === focus.id)
    if (dept) resolved = { kind: "department", name: dept.name, folder: `records/${dept.slug}/`, ...(dept.purpose ? { purpose: dept.purpose } : {}) }
  }
  return { ...(meta.title ? { name: meta.title } : {}), ...(meta.instruction ? { instruction: meta.instruction } : {}), ...(resolved ? { focus: resolved } : {}) }
}
