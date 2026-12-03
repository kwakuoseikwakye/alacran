"use client"

import { useEffect, useRef, useState, type FormEvent } from "react"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { installGithubSkill, previewGithubSkill } from "@/lib/assistant/actions"
import type { GithubPreview } from "@/lib/import/github"

/**
 * Whether the address names its commit by id (`…/tree/<id>/…`): 4 to 40 hex, since GitHub resolves short ids and
 * git's shortest abbreviation is 4. GitHub serves a commit from anyone's fork under the parent's name, so such a
 * commit may not be the repository's own work; the preview says so. A branch that happens to be hex ("cafe") is
 * warned about too, which only says more than needed.
 */
const namesCommitId = (address: string) => /^[0-9a-f]{4,40}$/i.test(address.split("/")[6] ?? "")

/**
 * "From GitHub" (Advanced only): an address, then every file the skill would add, then Install. GitHub is read
 * only in the submit handler, never in an effect, so nothing is fetched until the person presses Show files.
 * Its answers go in its own status line under the field, not the panel's, which sits thousands of pixels above.
 */
export function GithubImport({ companyId, onStart }: { companyId: string; onStart: () => void }) {
  const router = useRouter()
  const [address, setAddress] = useState("")
  const [preview, setPreview] = useState<GithubPreview | null>(null)
  const [pending, setPending] = useState(false)
  const [status, setStatus] = useState<string | null>(null)
  // Install's button can be far below the field once a long list closes: bring the answer into view.
  const statusRef = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    if (status) statusRef.current?.scrollIntoView({ block: "nearest" })
  }, [status])

  async function show(e: FormEvent) {
    e.preventDefault()
    onStart()
    setPreview(null)
    setStatus(null)
    setPending(true)
    const r = await previewGithubSkill(companyId, address)
    setPending(false)
    if (r.ok) setPreview(r)
    else setStatus(r.message)
  }

  async function install() {
    if (!preview) return
    setPending(true)
    const r = await installGithubSkill(companyId, preview.address, preview.commit)
    setPending(false)
    if (r.ok) {
      setStatus(`Skill added: ${preview.name}.${r.message ? ` ${r.message}` : ""}`)
      setPreview(null)
      setAddress("")
      router.refresh()
    } else setStatus(r.message ?? "That didn't work.")
  }

  return (
    <section aria-label="From GitHub">
      <h4>From GitHub</h4>
      <p className="skills-panel-note">
        Only add a skill you&apos;ve read and trust: one from the internet can tell your AI to do anything, and can carry code it might run.
        Nothing is read from GitHub until you press Show files.
      </p>
      <form className="skills-panel-import-form" onSubmit={show}>
        <Input
          type="url"
          value={address}
          onChange={(e) => {
            setAddress(e.target.value)
            setPreview(null)
            setStatus(null)
          }}
          placeholder="https://github.com/owner/repo/tree/main/skills/name"
          aria-label="Address of a skill's folder on GitHub"
          maxLength={500}
          required
          disabled={pending}
        />
        <Button
          type="submit"
          size="sm"
          variant="outline"
          disabled={pending || !address.trim()}
          title="Read this folder from GitHub and list every file. Nothing is installed yet."
        >
          {pending && !preview ? "Reading…" : "Show files"}
        </Button>
      </form>
      <p ref={statusRef} className="skills-panel-import-status" role="status">
        {status}
      </p>
      {preview ? <GithubPreviewList preview={preview} pending={pending} onInstall={() => void install()} onCancel={() => setPreview(null)} /> : null}
    </section>
  )
}

const size = (n: number) => (n < 1024 ? `${n} bytes` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`)

/** What Install would add: every file, what each is, and any setting that lets an AI do more. Pure. */
export function GithubPreviewList({ preview, pending, onInstall, onCancel }: { preview: GithubPreview; pending: boolean; onInstall: () => void; onCancel: () => void }) {
  const flagged = preview.files.filter((f) => f.script || f.executable || f.binary).length
  const repo = preview.address.replace(/^https:\/\//, "").split("/").slice(0, 3).join("/")
  return (
    <div className="skills-panel-import">
      <p>
        <strong>Installs as {preview.name}</strong>
      </p>
      {preview.description ? <p className="skills-panel-desc">{preview.description}</p> : null}
      <p className="skills-panel-note">
        {repo}, commit {preview.commit.slice(0, 7)}
      </p>
      {namesCommitId(preview.address) ? (
        <p className="skills-panel-note">
          GitHub shows commits from anyone&apos;s copy of a repository under its name, so this commit may not be the work of the people who
          run {repo}. Read it before you install.
        </p>
      ) : null}
      {flagged > 0 ? (
        <p className="skills-panel-note">
          {flagged} {flagged === 1 ? "file is" : "files are"} code, can run, or {flagged === 1 ? "isn't" : "aren't"} text. An AI using this skill could run{" "}
          {flagged === 1 ? "it" : "them"} on this computer.
        </p>
      ) : null}
      {preview.settings.length > 0 ? (
        <p className="skills-panel-note">
          Its SKILL.md also sets: {preview.settings.join(", ")}. Settings like these can let an AI do more while it uses this skill.
        </p>
      ) : null}
      <ul className="skills-panel-import-files">
        {preview.files.map((f) => (
          <li key={f.path}>
            <span className="skills-panel-name">{f.path}</span>
            <span className="skills-panel-desc">{size(f.bytes)}</span>
            {f.script ? <span className="skills-panel-badge">Script</span> : null}
            {f.executable ? <span className="skills-panel-badge">Can run</span> : null}
            {f.binary ? <span className="skills-panel-badge">Not text</span> : null}
            {f.text !== undefined ? (
              <details>
                <summary title="Read this file's text.">
                  Show<span className="sr-only"> {f.path}</span>
                </summary>
                <pre>{f.text}</pre>
              </details>
            ) : null}
          </li>
        ))}
      </ul>
      <div className="skills-panel-actions">
        <Button type="button" size="sm" disabled={pending} onClick={onInstall} title="Add these files to this company's skills.">
          {pending ? "Installing…" : `Install ${preview.name}`}
        </Button>
        <Button type="button" size="sm" variant="outline" disabled={pending} onClick={onCancel} title="Close this list. Nothing is installed.">
          Cancel
        </Button>
      </div>
    </div>
  )
}
