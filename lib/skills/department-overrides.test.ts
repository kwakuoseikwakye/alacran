import { describe, it, expect } from "vitest"
import { DEPARTMENTS_KEY, groupSkills, loadOverrides, nextOverrides, saveOverrides } from "./department-overrides"
import { DEPARTMENT_ORDER } from "../company-starter-packs"

describe("nextOverrides", () => {
  const path = "/co/.claude/skills/seo-audit/SKILL.md"

  it("records a move away from the derived department", () => {
    expect(nextOverrides({}, path, "Engineering", "Marketing")).toEqual({ [path]: "Engineering" })
  })

  it("drops the entry when the user files it back where it came from", () => {
    expect(nextOverrides({ [path]: "Engineering" }, path, "Marketing", "Marketing")).toEqual({})
  })

  it("never stores an override that merely agrees with today's default", () => {
    expect(nextOverrides({}, path, "Marketing", "Marketing")).toEqual({})
  })

  it("leaves other files alone", () => {
    const other = "/co/.claude/commands/digest.md"
    expect(nextOverrides({ [other]: "Engineering" }, path, "Sales", "Marketing")).toEqual({
      [other]: "Engineering",
      [path]: "Sales",
    })
  })
})

// AC24: grouping is on screen only — it reads and writes this browser's storage under one key, nothing else.
describe("filing on screen", () => {
  const fake = () => {
    const store = new Map<string, string>()
    return { store, getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) }
  }

  it("saveOverrides writes only the departments key", () => {
    const s = fake()
    saveOverrides({ "/co/.agents/skills/a/SKILL.md": "Sales" }, s)
    expect([...s.store.keys()]).toEqual([DEPARTMENTS_KEY])
    expect(loadOverrides(s)).toEqual({ "/co/.agents/skills/a/SKILL.md": "Sales" })
  })

  it("loadOverrides survives bad JSON, an array and no storage", () => {
    const s = fake()
    s.store.set(DEPARTMENTS_KEY, "{not json")
    expect(loadOverrides(s)).toEqual({})
    s.store.set(DEPARTMENTS_KEY, "[1]")
    expect(loadOverrides(s)).toEqual({})
    expect(loadOverrides(null)).toEqual({})
  })

  it("groupSkills orders groups by DEPARTMENT_ORDER, names within, and applies overrides", () => {
    const sk = (name: string, department: string) => ({ name, department, skillFile: `/co/.agents/skills/${name}/SKILL.md` })
    const skills = [sk("seo", "Marketing"), sk("mine", "General"), sk("copy", "Marketing"), sk("zed", "Engineering")]
    const groups = groupSkills(skills, { "/co/.agents/skills/zed/SKILL.md": "Sales" })
    expect(groups.map((g) => [g.department, g.skills.map((s) => s.name)])).toEqual([
      ["General", ["mine"]],
      ["Sales", ["zed"]],
      ["Marketing", ["copy", "seo"]],
    ])
    expect(DEPARTMENT_ORDER.indexOf("General")).toBeLessThan(DEPARTMENT_ORDER.indexOf("Sales"))
  })
})
