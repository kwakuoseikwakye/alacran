"use client"

import { useState, type FormEvent } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { installGithubSkill, previewGithubSkill } from "@/lib/assistant/actions"
import type { GithubPreview } from "@/lib/import/github"

type Result = { ok: boolean; message?: string }

/**
 * "From GitHub" (Advanced only): an address, then every file the skill would add, then Install. GitHub is read
 * only in the submit handler, never in an effect, so nothing is fetched until the person presses Show files.
 */
export function GithubImport({ companyId, onStart, onDone }: { companyId: string; onStart: () => void; onDone: (r: Result) => void }) {
  const [address, setAddress] = useState("")
  const [preview, setPreview] = useState<GithubPreview | null>(null)
  const [pending, setPending] = useState(false)

  async function show(e: FormEvent) {
    e.preventDefault()
    onStart()
    setPreview(null)
    setPending(true)
    const r = await previewGithubSkill(companyId, address)
    setPending(false)
    if (r.ok) setPreview(r)
    else onDone(r)
  }

  async function install() {
    if (!preview) return
    setPending(true)
    const r = await installGithubSkill(companyId, preview.address, preview.commit)
    setPending(false)
    if (r.ok) {
      setPreview(null)
      setAddress("")
    }
    onDone(r)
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
          }}
          placeholder="https://github.com/owner/repo/tree/main/skills/name"
          aria-label="Address of a skill's folder on GitHub"
          maxLength={500}
          required
        />
        <Button type="submit" size="sm" variant="outline" disabled={pending || !address.trim()}>
          {pending && !preview ? "Reading…" : "Show files"}
        </Button>
      </form>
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
                <summary>Show</summary>
                <pre>{f.text}</pre>
              </details>
            ) : null}
          </li>
        ))}
      </ul>
      <div className="skills-panel-actions">
        <Button type="button" size="sm" disabled={pending} onClick={onInstall}>
          {pending ? "Installing…" : "Install"}
        </Button>
        <Button type="button" size="sm" variant="outline" disabled={pending} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  )
}
