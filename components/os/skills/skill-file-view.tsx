"use client"

import { useEffect, useState } from "react"
import { ArrowLeft, FileText, Folder } from "lucide-react"
import { Button } from "@/components/ui/button"
import { FileActions } from "@/components/file-actions"
import { SkillEditor } from "@/components/skill-editor"
import { getActivityDetail } from "@/lib/get-activity-detail"
import type { SkillFileNode } from "@/lib/os/skills/types"

/** What the Skills list has open: a file or folder inside one skill. */
export type OpenSkillItem = {
  path: string
  name: string
  kind: "file" | "folder"
  /** The skill's own folder. */
  skillDir: string
  /** Shipped and kept up to date by Alacrán: shown read-only. */
  appManaged: boolean
  /** A folder's contents, from the server-built tree. */
  children?: SkillFileNode[]
  /** Open straight into editing (a skill that was just made). */
  startEditing?: boolean
}

const parentOf = (p: string) => p.slice(0, p.lastIndexOf("/"))

/**
 * One file or folder of a skill, in the panel beside the chat. The content is read with the unchanged
 * read path (getActivityDetail). A skill the user owns can be edited and its files renamed, moved and
 * deleted; an app-shipped one is shown read-only, with no controls at all. Every write goes through
 * the shared functions, which refuse anything outside the skill with a sentence.
 */
export function SkillFileView({
  item,
  companyRoot,
  canWrite,
  onBack,
  onDone,
}: {
  item: OpenSkillItem
  companyRoot: string
  /** False for a folder Alacrán only opens: nothing is written there. */
  canWrite: boolean
  onBack: () => void
  /** After a create, move or delete here: what was done, in a sentence. The view closes. */
  onDone: (done: string) => void
}) {
  const [content, setContent] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [editing, setEditing] = useState(item.startEditing === true)
  const owned = canWrite && !item.appManaged
  // The top-level SKILL.md is what makes the folder a skill: it is removed with the skill, never alone.
  const isTopSkillMd = item.kind === "file" && parentOf(item.path) === item.skillDir && item.name === "SKILL.md"

  useEffect(() => {
    if (item.kind !== "file") return
    let live = true
    setContent(null)
    setProblem(null)
    getActivityDetail(item.path).then((r) => {
      if (!live) return
      if (!r.ok) setProblem(r.message)
      else if (r.content.includes("\0")) setProblem("This file isn't text, so it can't be shown here.")
      else setContent(r.content)
    })
    return () => {
      live = false
    }
  }, [item.kind, item.path])

  const binary = problem !== null
  return (
    <section className="skill-file-view" aria-label={item.name}>
      <div className="skill-file-view-top">
        <Button type="button" size="sm" variant="ghost" onClick={onBack}>
          <ArrowLeft className="size-3.5" aria-hidden /> Back to skills
        </Button>
        <h3>
          {item.kind === "folder" ? <Folder className="size-3.5" aria-hidden /> : <FileText className="size-3.5" aria-hidden />}
          <span>{item.name}</span>
        </h3>
        {item.kind === "file" && owned && !binary && !editing ? (
          <Button type="button" size="sm" variant="outline" disabled={content === null} onClick={() => setEditing(true)}>
            Edit
          </Button>
        ) : null}
      </div>

      {item.appManaged ? (
        <p className="skill-file-view-note">Alacrán keeps this skill up to date, so it is read-only here. Use Make my own copy in the list to get one you can change.</p>
      ) : null}

      {item.kind === "folder" ? (
        (item.children ?? []).length === 0 ? (
          <p className="skill-file-view-note">This folder is empty.</p>
        ) : (
          <ul className="skill-file-view-list">
            {(item.children ?? []).map((child) => (
              <li key={child.path}>
                {child.kind === "folder" ? <Folder className="size-3.5" aria-hidden /> : <FileText className="size-3.5" aria-hidden />}
                {child.name}
              </li>
            ))}
          </ul>
        )
      ) : problem ? (
        <p className="skill-file-view-note">{problem}</p>
      ) : content === null ? (
        <p className="skill-file-view-note">Reading…</p>
      ) : (
        <>
          {content === "" && !editing ? <p className="skill-file-view-note">This file is empty.</p> : null}
          {owned ? (
            <SkillEditor key={item.path} path={item.path} initialContent={content} editing={editing} onEditingChange={setEditing} onSaved={setContent} />
          ) : content ? (
            <pre className="skill-file-view-text">{content}</pre>
          ) : null}
        </>
      )}

      {owned ? (
        <FileActions
          companyRoot={companyRoot}
          parentPath={item.kind === "folder" ? item.path : parentOf(item.path)}
          selectedPath={item.path}
          selectedName={item.name}
          canModifySelection={!isTopSkillMd}
          skillDir={isTopSkillMd ? item.skillDir : undefined}
          onDone={onDone}
        />
      ) : null}
    </section>
  )
}
