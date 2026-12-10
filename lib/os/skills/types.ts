export type SkillProvenance = 'company' | 'command' | 'pack' | 'global';

export type SkillStatus = 'live' | 'learning' | 'planned';

export type CatalogSkill = {
  id: string;
  name: string;
  description: string;
  category: string;
  provenance: SkillProvenance;
  provenanceLabel: string;
  filePath: string;
  isEditable: boolean;
  status?: SkillStatus;
  markdown?: string;
};

/** One file or folder inside a skill, for the Skills list. `path` is absolute. */
export type SkillFileNode = { name: string; path: string; kind: 'file' | 'folder'; children?: SkillFileNode[] };

/** A skill as the Skills list beside the chat shows it. Plain data, so it crosses to the client. */
export type PanelSkill = {
  name: string;
  description: string;
  /** The department derived from the pack that ships it; regrouping on screen overrides it. */
  department: string;
  /** Shipped and kept up to date by Alacrán: read-only, with Make my own copy. */
  appManaged: boolean;
  /** Absolute skill folder and its SKILL.md (also the key for on-screen grouping). */
  dir: string;
  skillFile: string;
  files: SkillFileNode[];
  /** More files than the list shows. */
  truncated: boolean;
};

/** Where "Add a skill" can bring one from: Alacrán's packs and the library on this computer. */
export type PanelSources = {
  packs: Array<{ pack: string; label: string; skills: Array<{ name: string; description: string }> }>;
  library: Array<{ name: string; description: string }>;
};
