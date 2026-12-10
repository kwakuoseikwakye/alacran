import { describe, it, expect, afterEach, vi } from 'vitest';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { listSkillFiles, readSkillsCatalog } from './catalog';
import { DEPARTMENT_ORDER } from '@/lib/skills/departments';

const REAL_PACKS = path.resolve(__dirname, '../../../templates/packs');
const dirs: string[] = [];
const tmp = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'alacran-catalog-'));
  dirs.push(d);
  return d;
};
const put = (root: string, rel: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), text);
};
afterEach(() => {
  vi.unstubAllEnvs();
  while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true });
});

// AC20: only this company's `.agents/skills/*/SKILL.md` — never the mirrors, commands, packs or the machine's skills.
describe('readSkillsCatalog', () => {
  it('lists only .agents/skills, with the frontmatter description', async () => {
    const root = tmp();
    put(root, '.agents/skills/a/SKILL.md', '---\nname: a\ndescription: Does A.\n---\nBody');
    put(root, '.agents/skills/stray/README.md', 'not a skill');
    put(root, '.claude/skills/b/SKILL.md', '---\ndescription: B.\n---\n');
    put(root, '.claude/commands/c.md', '---\ndescription: C.\n---\n');
    const packs = tmp();
    put(packs, 'marketing/.agents/skills/p/SKILL.md', '---\ndescription: P.\n---\n');
    const global = tmp();
    put(global, 'g/SKILL.md', '---\ndescription: G.\n---\n');
    vi.stubEnv('FOUNDER_OS_SKILLS_DIR', global);

    const catalog = await readSkillsCatalog(root, 'Acme', { packsRoot: packs });
    expect(catalog.map((s) => s.id)).toEqual(['a']);
    expect(catalog[0]).toMatchObject({ name: 'a', description: 'Does A.', filePath: '.agents/skills/a/SKILL.md', isEditable: true, provenance: 'company' });
  });

  it("marks a stamped pack's skill read-only under its department, a user's own editable under General, in DEPARTMENT_ORDER", async () => {
    const root = tmp();
    put(root, '.claude/commands/draft-campaign.md', 'x');
    put(root, '.agents/vendored/UPSTREAM-marketing.md', fs.readFileSync(path.join(REAL_PACKS, 'marketing/.agents/vendored/UPSTREAM-marketing.md'), 'utf8'));
    put(root, '.agents/skills/copywriting/SKILL.md', fs.readFileSync(path.join(REAL_PACKS, 'marketing/.agents/skills/copywriting/SKILL.md'), 'utf8'));
    put(root, '.agents/skills/zz-mine/SKILL.md', '---\ndescription: Mine.\n---\n');

    const catalog = await readSkillsCatalog(root, 'Acme', { packsRoot: REAL_PACKS });
    expect(catalog.map((s) => [s.id, s.category, s.isEditable])).toEqual([
      ['zz-mine', 'General', true],
      ['copywriting', 'Marketing', false],
    ]);
    expect(DEPARTMENT_ORDER.indexOf('General')).toBeLessThan(DEPARTMENT_ORDER.indexOf('Marketing'));
  });

  it('a company with no shared folder has no skills', async () => {
    expect(await readSkillsCatalog(tmp(), 'Acme')).toEqual([]);
  });
});

describe('listSkillFiles', () => {
  it('nests folders first, hides .git and .DS_Store, and skips links', async () => {
    const dir = tmp();
    put(dir, 'SKILL.md', 'x');
    put(dir, 'references/b.md', 'x');
    put(dir, 'references/deep/c.md', 'x');
    put(dir, '.git/HEAD', 'x');
    put(dir, '.DS_Store', 'x');
    fs.symlinkSync('/etc/hosts', path.join(dir, 'hosts'));
    fs.symlinkSync(os.tmpdir(), path.join(dir, 'outside'));

    const { nodes, truncated } = await listSkillFiles(dir);
    expect(truncated).toBe(false);
    const shape = (ns: typeof nodes): unknown => ns.map((n) => (n.kind === 'folder' ? { [n.name]: shape(n.children ?? []) } : n.name));
    expect(shape(nodes)).toEqual([{ references: [{ deep: ['c.md'] }, 'b.md'] }, 'SKILL.md']);
    expect(nodes[1].path).toBe(path.join(dir, 'SKILL.md'));
  });

  it('stops at the cap and says so', async () => {
    const dir = tmp();
    for (let i = 0; i < 5; i++) put(dir, `f${i}.md`, 'x');
    const { nodes, truncated } = await listSkillFiles(dir, 3);
    expect(nodes).toHaveLength(3);
    expect(truncated).toBe(true);
  });
});
