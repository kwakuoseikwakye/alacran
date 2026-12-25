"use client"

import { useEffect, useRef, useState, type FormEvent } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { FileText, Folder, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { FileActions } from "@/components/file-actions"
import { PortableSkillsButton } from "@/components/portable-skills-button"
import { ImportButton } from "@/components/os/import/import-button"
import { SkillFileView, type OpenSkillItem } from "@/components/os/skills/skill-file-view"
import { GithubImport } from "@/components/os/skills/github-import"
import { useAdvancedMode } from "@/components/advanced-only"
import { useDrawer } from "@/components/os/drawer"
import { prefersReducedMotion, shouldBlend } from "@/components/os/motion"
import { addLibrarySkill, addPackSkill, copySkill, createSkill } from "@/lib/assistant/actions"
import { DEPARTMENT_ORDER } from "@/lib/company-starter-packs"
import { groupSkills, loadOverrides, nextOverrides, saveOverrides, type DepartmentOverrides } from "@/lib/skills/department-overrides"
import type { PanelSkill, PanelSources, SkillFileNode } from "@/lib/os/skills/types"

/** "When it gets used": one short sentence. The server enforces the same limit. */
const DESCRIPTION_MAX = 160
/** The slide out; the same .22s as .skills-panel[data-closing] in globals.css. */
const PANEL_CLOSE_MS = 220
/** The skill last open in the panel, so the drawer goes on there when another chat opens. */
let last: OpenSkillItem | null = null

type Props = PanelSources & {
  companyId: string
  companyRoot: string
  companyName: string
  skills: PanelSkill[]
  needsMove: boolean
  /** The chat without the panel. */
  closeHref: string
  /** False for a folder Alacrán only opens: the list is read-only there. */
  canWrite: boolean
}

/**
 * The company's skills, beside the chat (`?skills=1`). Only `.agents/skills`: each skill with its "when it
 * gets used" line and, expanded, its real files and folders. Opening one shows it here; the chat beside it
 * stays live. Grouping is this computer's view only (localStorage). Every write goes through the shared
 * server functions and ends in a refresh, so the tree is always the real folder.
 */
export function SkillsPanel(props: Props) {
  const { companyId, companyRoot, companyName, skills, needsMove, closeHref, canWrite } = props
  const router = useRouter()
  const headingRef = useRef<HTMLHeadingElement>(null)
  // The panel is where focus goes when it opens, once: never again, so typing elsewhere isn't stolen.
  const kept = useDrawer(`skills:${companyId}`, headingRef)
  const [open, setOpen] = useState<OpenSkillItem | null>(kept ? last : null)
  useEffect(() => {
    last = open
  }, [open])
  const [overrides, setOverrides] = useState<DepartmentOverrides>({})
  const [message, setMessage] = useState<string | null>(null)
  // A status line answers the last thing done: any new view or new action replaces or clears it.
  const show = (item: OpenSkillItem | null) => {
    setMessage(null)
    setOpen(item)
  }

  // Closing slides the panel out before the page drops it. Any plain click on a link to the chat without the
  // panel (its own Close and the toolbar's Skills button) waits for the slide (CSS: .skills-panel[data-closing]),
  // then goes. Capture phase, so it runs before Next's Link handler, which then sees the click handled.
  const panelRef = useRef<HTMLElement>(null)
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      const panel = panelRef.current
      if (!panel || event.defaultPrevented || !shouldBlend(event, false) || prefersReducedMotion()) return
      const a = (event.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null
      if (!a || a.href !== new URL(closeHref, window.location.href).href) return
      event.preventDefault()
      if (panel.hasAttribute("data-closing")) return
      panel.setAttribute("data-closing", "")
      setTimeout(() => router.push(closeHref, { scroll: false }), PANEL_CLOSE_MS)
    }
    window.addEventListener("click", onClick, true)
    return () => window.removeEventListener("click", onClick, true)
  }, [closeHref, router])

  // The answer to what was just done can be far above the button pressed (the library is at the bottom).
  const statusRef = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    if (message) statusRef.current?.scrollIntoView({ block: "nearest" })
  }, [message])
  // localStorage exists only in the browser; the derived grouping is a correct first paint.
  useEffect(() => setOverrides(loadOverrides()), [])

  function regroup(skill: PanelSkill, department: string) {
    setOverrides((current) => {
      const next = nextOverrides(current, skill.skillFile, department, skill.department)
      saveOverrides(next)
      return next
    })
  }

  async function after(result: { ok: boolean; message?: string }, done: string) {
    setMessage(result.ok ? (result.message ? `${done} ${result.message}` : done) : (result.message ?? "That didn't work."))
    if (result.ok) router.refresh()
  }

  const owned = new Set(skills.map((s) => s.name))
  return (
    <aside ref={panelRef} className="skills-panel" data-kept={kept ? "" : undefined} aria-labelledby="skills-panel-title">
      <header className="skills-panel-top">
        <h2 id="skills-panel-title" ref={headingRef} tabIndex={-1}>
          Skills
        </h2>
        <Link href={closeHref} scroll={false} className="skills-panel-close" aria-label="Close skills">
          <X className="size-4" aria-hidden /> Close
        </Link>
      </header>

      {message ? (
        <p ref={statusRef} className="skills-panel-message" role="status">
          {message}
        </p>
      ) : null}

      {open ? (
        <SkillFileView
          item={open}
          companyRoot={companyRoot}
          canWrite={canWrite}
          onBack={() => show(null)}
          onDone={(done) => {
            setOpen(null)
            setMessage(done)
          }}
        />
      ) : (
        <>
          <p className="skills-panel-intro">
            What {companyName}&apos;s assistant knows how to do. Every AI the company uses gets the same skills.
          </p>

          {canWrite ? (
            <div className="skills-panel-tools">
              <NewSkillForm
                onStart={() => setMessage(null)}
                onDone={(r) => {
                  void after(r, "Skill made.")
                  if (r.ok && "path" in r && r.path) {
                    setOpen({ path: r.path, name: "SKILL.md", kind: "file", skillDir: r.path.slice(0, r.path.lastIndexOf("/")), appManaged: false, startEditing: true })
                  }
                }}
                companyId={companyId}
              />
              <AddSkill sources={props} have={owned} companyId={companyId} onStart={() => setMessage(null)} onDone={(r) => void after(r, "Skill added.")} />
            </div>
          ) : null}

          {needsMove && canWrite ? <PortableSkillsButton agentId={companyId} companyName={companyName} /> : null}
          {skills.length === 0 ? <p className="skills-panel-empty">No skills yet.</p> : null}

          {groupSkills(skills, overrides).map((group) => (
            <section key={group.department} className="skills-panel-group" aria-label={group.department}>
              <h3>{group.department}</h3>
              {group.skills.map((skill) => (
                <details key={skill.name} className="skills-panel-skill">
                  <summary>
                    <span className="skills-panel-name">{skill.name}</span>
                    <span className="skills-panel-desc">{skill.description}</span>
                    {skill.appManaged ? <span className="skills-panel-badge">From Alacrán</span> : null}
                  </summary>
                  <div className="skills-panel-body">
                    <SkillTree nodes={skill.files} skill={skill} onOpen={show} />
                    {skill.truncated ? <p className="skills-panel-note">More files than can be shown here.</p> : null}
                    <div className="skills-panel-actions">
                      {canWrite && !skill.appManaged ? <FileActions companyRoot={companyRoot} parentPath={skill.dir} skillDir={skill.dir} onDone={setMessage} /> : null}
                      {canWrite && skill.appManaged ? (
                        <CopyForm
                          companyId={companyId}
                          skill={skill.name}
                          onDone={(r) => {
                            void after(r, "Your copy is made.")
                            if (r.ok && "path" in r && r.path) {
                              setOpen({ path: r.path, name: "SKILL.md", kind: "file", skillDir: r.path.slice(0, r.path.lastIndexOf("/")), appManaged: false })
                            }
                          }}
                        />
                      ) : null}
                      <label className="skills-panel-group-select">
                        <span>Group</span>
                        <select
                          aria-label={`Group for ${skill.name}`}
                          value={overrides[skill.skillFile] ?? skill.department}
                          onChange={(e) => regroup(skill, e.target.value)}
                        >
                          {DEPARTMENT_ORDER.map((d) => (
                            <option key={d} value={d}>
                              {d}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                  </div>
                </details>
              ))}
            </section>
          ))}
        </>
      )}
    </aside>
  )
}

/** A skill's files and folders; folders are native disclosures, so nothing tracks which are open. */
function SkillTree({ nodes, skill, onOpen }: { nodes: SkillFileNode[]; skill: PanelSkill; onOpen: (item: OpenSkillItem) => void }) {
  const open = (node: SkillFileNode) =>
    onOpen({ path: node.path, name: node.name, kind: node.kind, skillDir: skill.dir, appManaged: skill.appManaged, children: node.children })
  return (
    <ul className="skills-panel-tree">
      {nodes.map((node) =>
        node.kind === "folder" ? (
          <li key={node.path}>
            <details>
              <summary>
                <Folder className="size-3.5" aria-hidden />
                {node.name}
              </summary>
              <button type="button" className="skills-panel-open-folder" onClick={() => open(node)}>
                Open {node.name}
              </button>
              <SkillTree nodes={node.children ?? []} skill={skill} onOpen={onOpen} />
            </details>
          </li>
        ) : (
          <li key={node.path}>
            <button type="button" onClick={() => open(node)}>
              <FileText className="size-3.5" aria-hidden />
              {node.name}
            </button>
          </li>
        )
      )}
    </ul>
  )
}

type Result = { ok: boolean; message?: string; path?: string }

function NewSkillForm({ companyId, onStart, onDone }: { companyId: string; onStart: () => void; onDone: (r: Result) => void }) {
  const [name, setName] = useState("")
  const [when, setWhen] = useState("")
  const [pending, setPending] = useState(false)
  async function submit(e: FormEvent) {
    e.preventDefault()
    setPending(true)
    const r = await createSkill(companyId, name, when)
    setPending(false)
    if (r.ok) {
      setName("")
      setWhen("")
    }
    onDone(r)
  }
  return (
    <details className="skills-panel-form" onToggle={(e) => e.currentTarget.open && onStart()}>
      <summary>New skill</summary>
      <form onSubmit={submit}>
        <label>
          <span>Name</span>
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Weekly invoices" maxLength={100} required />
        </label>
        <label>
          <span>When it gets used</span>
          <Input
            value={when}
            onChange={(e) => setWhen(e.target.value)}
            placeholder="When a customer asks for an invoice."
            maxLength={DESCRIPTION_MAX}
            required
          />
        </label>
        <p className="skills-panel-note">One short sentence. Your assistant reads it to decide when to use the skill.</p>
        <Button type="submit" size="sm" disabled={pending || !name.trim() || !when.trim()}>
          {pending ? "Making…" : "Make the skill"}
        </Button>
      </form>
    </details>
  )
}

function CopyForm({ companyId, skill, onDone }: { companyId: string; skill: string; onDone: (r: Result) => void }) {
  const [name, setName] = useState(`my-${skill}`)
  const [pending, setPending] = useState(false)
  async function submit(e: FormEvent) {
    e.preventDefault()
    setPending(true)
    const r = await copySkill(companyId, skill, name)
    setPending(false)
    onDone(r)
  }
  return (
    <form className="skills-panel-copy" onSubmit={submit}>
      <Input value={name} onChange={(e) => setName(e.target.value)} aria-label={`Name for your copy of ${skill}`} maxLength={100} required />
      <Button type="submit" size="sm" variant="outline" disabled={pending || !name.trim()}>
        {pending ? "Copying…" : "Make my own copy"}
      </Button>
    </form>
  )
}

function AddSkill({
  sources,
  have,
  companyId,
  onStart,
  onDone,
}: {
  sources: PanelSources
  have: Set<string>
  companyId: string
  onStart: () => void
  onDone: (r: Result) => void
}) {
  const [pending, setPending] = useState<string | null>(null)
  // Advanced only: a skill from the internet is the one source this panel can't vouch for.
  const advanced = useAdvancedMode()
  async function add(key: string, call: () => Promise<Result>) {
    setPending(key)
    const r = await call()
    setPending(null)
    onDone(r)
  }
  const row = (key: string, name: string, description: string, call: () => Promise<Result>) => (
    <li key={key}>
      <span className="skills-panel-name">{name}</span>
      <span className="skills-panel-desc">{description}</span>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={have.has(name) || pending !== null}
        onClick={() => void add(key, call)}
        title={have.has(name) ? "This company already has this skill." : "Add a copy of this skill to this company."}
      >
        {have.has(name) ? "Already added" : pending === key ? "Adding…" : "Add"}
      </Button>
    </li>
  )
  return (
    <details className="skills-panel-form" onToggle={(e) => e.currentTarget.open && onStart()}>
      <summary>Add a skill</summary>
      <p className="skills-panel-note">A copy lands in this company. One you already have is never replaced.</p>
      {sources.packs.map((p) => (
        <section key={p.pack} aria-label={`From Alacrán's ${p.label} pack`}>
          <h4>From Alacrán&apos;s {p.label} pack</h4>
          <ul className="skills-panel-sources">{p.skills.map((s) => row(`${p.pack}/${s.name}`, s.name, s.description, () => addPackSkill(companyId, p.pack, s.name)))}</ul>
        </section>
      ))}
      <section aria-label="From your library">
        <h4>From your library</h4>
        {sources.library.length === 0 ? <p className="skills-panel-note">Your library is empty. Bring in skills from other AI apps on this computer first.</p> : null}
        <ul className="skills-panel-sources">{sources.library.map((s) => row(`library/${s.name}`, s.name, s.description, () => addLibrarySkill(companyId, s.name)))}</ul>
        <ImportButton />
      </section>
      {advanced ? <GithubImport companyId={companyId} onStart={onStart} /> : null}
    </details>
  )
}
