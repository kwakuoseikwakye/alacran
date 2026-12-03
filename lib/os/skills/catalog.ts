import { promises as fs } from 'node:fs';
import path from 'node:path';
import { readCompanySkills } from '@/lib/assistant/skills';
import { departmentsByPath, DEPARTMENT_ORDER } from '@/lib/skills/departments';
import { isAppManagedSkillPath } from '@/lib/vendored-skills';
import type { CatalogSkill, SkillFileNode } from './types';

/**
 * The company's skills: exactly `.agents/skills/<name>/SKILL.md`, read by the same function the chat prompt
 * names them with (uncapped here), so the list and the prompt cannot disagree. Each carries its department
 * and whether it is the user's to change. Ordered by department, then name. `packsRoot` is for tests.
 */
export async function readSkillsCatalog(
  companyRoot: string,
  companyName: string,
  options?: { packsRoot?: string },
): Promise<CatalogSkill[]> {
  const skills = await readCompanySkills(companyRoot, Infinity);
  const departments = await departmentsByPath(skills.map((s) => s.path), options?.packsRoot);
  const out = await Promise.all(
    skills.map(async (s): Promise<CatalogSkill> => ({
      id: s.name,
      name: s.name,
      description: s.description,
      category: departments[s.path],
      provenance: 'company',
      provenanceLabel: companyName,
      filePath: s.path,
      isEditable: !(await isAppManagedSkillPath(companyRoot, path.join(companyRoot, ...s.path.split('/')), options?.packsRoot)),
      status: 'live',
    })),
  );
  const rank = (c: string) => (DEPARTMENT_ORDER.includes(c) ? DEPARTMENT_ORDER.indexOf(c) : DEPARTMENT_ORDER.length);
  return out.sort((a, b) => rank(a.category) - rank(b.category) || a.name.localeCompare(b.name));
}

/** Never worth listing inside a skill. */
const HIDDEN = new Set(['.git', 'node_modules', '.DS_Store']);
/** At most this many files and folders per skill; more is said, not shown. */
export const SKILL_FILES_MAX = 500;

/**
 * A skill folder's files and folders, recursively: folders first, then by name. Links are skipped, never
 * followed, so the tree only ever shows what is really inside the skill.
 */
export async function listSkillFiles(dir: string, max: number = SKILL_FILES_MAX): Promise<{ nodes: SkillFileNode[]; truncated: boolean }> {
  let count = 0;
  let truncated = false;
  const walk = async (at: string): Promise<SkillFileNode[]> => {
    const entries = (await fs.readdir(at, { withFileTypes: true }).catch(() => []))
      .filter((e) => !HIDDEN.has(e.name) && (e.isDirectory() || e.isFile()))
      .sort((a, b) => (a.isDirectory() === b.isDirectory() ? a.name.localeCompare(b.name) : a.isDirectory() ? -1 : 1));
    const nodes: SkillFileNode[] = [];
    for (const e of entries) {
      if (count >= max) {
        truncated = true;
        break;
      }
      count++;
      const p = path.join(at, e.name);
      nodes.push(e.isDirectory() ? { name: e.name, path: p, kind: 'folder', children: await walk(p) } : { name: e.name, path: p, kind: 'file' });
    }
    return nodes;
  };
  const nodes = await walk(dir);
  return { nodes, truncated };
}
