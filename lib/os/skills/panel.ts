import path from 'node:path';
import { readSkillsCatalog, listSkillFiles } from './catalog';
import type { PanelSkill, PanelSources } from './types';
import { COMPANY_STARTER_PACKS } from '@/lib/company-starter-packs';
import { DEFAULT_PACKS_ROOT, listPackSkills } from '@/lib/vendored-skills';
import { listLibrary } from '@/lib/skills/library';
import { needsPortableSkills } from '@/lib/portable-skills';

export type SkillsPanelData = PanelSources & {
  skills: PanelSkill[];
  /** The list is empty because the company's commands still sit where only Claude Code reads them. */
  needsMove: boolean;
};

/**
 * Everything the Skills list beside the chat shows, read only while it is open. File reads only: the
 * old-layout check runs only when the list is empty, so a company with skills pays nothing for it.
 */
export async function readSkillsPanel(
  agent: { name: string; rootPath: string },
  packsRoot: string = DEFAULT_PACKS_ROOT,
  deps: { libraryDir?: string } = {},
): Promise<SkillsPanelData> {
  const catalog = await readSkillsCatalog(agent.rootPath, agent.name, { packsRoot });
  const skills = await Promise.all(
    catalog.map(async (s): Promise<PanelSkill> => {
      const dir = path.join(agent.rootPath, '.agents', 'skills', s.id);
      const { nodes, truncated } = await listSkillFiles(dir);
      return {
        name: s.id,
        description: s.description,
        department: s.category,
        appManaged: !s.isEditable,
        dir,
        skillFile: path.join(dir, 'SKILL.md'),
        files: nodes,
        truncated,
      };
    }),
  );
  const [packs, library] = await Promise.all([listPackSkills(packsRoot), listLibrary(deps)]);
  const needsMove = skills.length === 0 && (await needsPortableSkills(agent.rootPath, packsRoot).catch(() => false));
  return {
    skills,
    packs: packs.map((p) => ({
      pack: p.pack,
      label: COMPANY_STARTER_PACKS.find((c) => c.dirName === p.pack)?.label ?? p.pack,
      skills: p.skills.map((s) => ({ name: s.name, description: s.description })),
    })),
    library: library.map((l) => ({ name: l.name, description: l.description })),
    needsMove,
  };
}
