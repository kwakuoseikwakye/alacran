"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { CopyButton } from "@/components/copy-button"
import { InstallButton, SignInButton } from "@/components/connect-panel"
import { ImportButton } from "@/components/os/import/import-button"
import { RemoveCompanyButton } from "@/components/remove-company-button"
import { BackupCompanyButton } from "@/components/backup-company-button"
import { recheckConnectStatus } from "@/lib/connect/connect-actions"
import { removeLibrarySkill } from "@/lib/import/actions"
import { getBackupStates } from "@/lib/github/github-actions"
import { readinessOf, visibleAiStatuses, type Readiness } from "@/lib/executor-readiness"
import { useAdvancedMode } from "@/components/advanced-only"
import { AI_EXECUTORS, canChat, type AiExecutorId } from "@/lib/ai-executors"
import type { ToolStatus } from "@/lib/connect/connect-status-impl"
import type { LibrarySkill } from "@/lib/skills/library"
import type { AgentKind } from "@/lib/adapters/types"

/**
 * One settings section. Replaces the Card each of these used to be: a settings
 * page is a document you scan, and five bordered boxes stacked in a column give
 * every heading the same weight as every other while adding four edges nobody
 * reads. The index beside them is plain anchors — a native platform feature
 * that needs no state and keeps the browser's own back button working.
 *
 * `alias` keeps an old anchor alive. It sits at the section's own top edge with
 * the section's scroll margin, so a jump to it lands on the heading, not below it.
 */
export function Section({
  id,
  alias,
  title,
  children,
}: {
  id: string
  alias?: string
  title: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <section id={id} className="a-rise">
      {alias && <span id={alias} className="pref-alias" aria-hidden="true" />}
      <h3 className="font-display text-base font-bold">{title}</h3>
      <div className="mt-3 space-y-2.5">{children}</div>
    </section>
  )
}

/** One boxed setting — a label/description pair on the left, one control on
 *  the right. Matches the reviewed workspace prototype's `.opt` row instead
 *  of loose, unboxed lines: a page of toggles reads faster when each one has
 *  an edge to click inside of. */
export function Row({
  title,
  description,
  children,
}: {
  title: React.ReactNode
  description?: React.ReactNode
  children?: React.ReactNode
}) {
  return (
    <div className="native-setting-row">
      <div className="min-w-0">
        <p className="text-sm font-semibold">{title}</p>
        {description && <p className="text-xs text-muted-foreground">{description}</p>}
      </div>
      {children && <div className="shrink-0">{children}</div>}
    </div>
  )
}

const READINESS_LABEL: Record<Readiness, string> = {
  ready: "Ready",
  "needs-sign-in": "Needs you to sign in",
  "not-installed": "Not installed",
}

/** Statuses come from the page, which reads them through the memoized probe. Only "Check again" looks afresh. */
export function AiAgentsSection({ initial }: { initial: ToolStatus[] }) {
  const advanced = useAdvancedMode()
  const [statuses, setStatuses] = useState(initial)
  const [checking, setChecking] = useState(false)
  const [failed, setFailed] = useState(false)

  async function recheck() {
    setChecking(true)
    setFailed(false)
    try {
      setStatuses((await recheckConnectStatus()).aiExecutors)
    } catch {
      setFailed(true)
    } finally {
      setChecking(false)
    }
  }

  return (
    <Section id="ai" title="AI agents">
      <p className="text-sm text-muted-foreground">
        The AI apps Alacrán can use on this computer. Each company picks one of the ready ones on its Company profile.
      </p>
      {visibleAiStatuses(statuses, advanced).map((s) => {
        const readiness = readinessOf(s)
        const chats = Object.hasOwn(AI_EXECUTORS, s.id) && canChat(AI_EXECUTORS[s.id as AiExecutorId])
        return (
          <Row
            key={s.id}
            title={s.label}
            description={`${READINESS_LABEL[readiness]}${chats ? "" : " · Can't answer in chat in Alacrán yet"}`}
          >
            {readiness === "not-installed" && s.installId && <InstallButton id={s.installId} variant="outline" onDone={() => void recheck()} />}
            {readiness === "needs-sign-in" && <SignInButton executorId={s.id} />}
          </Row>
        )
      })}
      <div className="flex items-center gap-3 pt-1">
        <Button type="button" variant="outline" size="sm" onClick={() => void recheck()} disabled={checking}>
          <RefreshCw className={`size-3.5 ${checking ? "animate-spin" : ""}`} />
          {checking ? "Checking…" : "Check again"}
        </Button>
        {failed && <p className="text-xs text-destructive">Couldn&apos;t check right now. Try again in a moment.</p>}
      </div>
    </Section>
  )
}

function RemoveFromLibraryButton({ name }: { name: string }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  async function confirm() {
    setBusy(true)
    const result = await removeLibrarySkill(name)
    setBusy(false)
    if (result.ok) router.refresh()
    else setMessage(result.message)
  }

  return (
    <div className="space-y-1">
      <AlertDialog>
        <AlertDialogTrigger asChild>
          <Button size="sm" variant="outline" disabled={busy}>
            Remove from library
          </Button>
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove &quot;{name}&quot; from your library?</AlertDialogTitle>
            <AlertDialogDescription>
              Companies that already have it keep their copy. The original on this computer isn&apos;t touched, so you
              can bring it in again later.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => void confirm()}>Remove</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {message && <p className="text-xs text-destructive">{message}</p>}
    </div>
  )
}

export function SkillsLibrarySection({ skills }: { skills: LibrarySkill[] }) {
  return (
    <Section id="skills" title="Skills library">
      <p className="text-sm text-muted-foreground">
        Skills you brought in from other AI apps on this computer, kept in Alacrán&apos;s library. To give one
        to a company, open Skills beside its chat and choose Add a skill.
      </p>
      {skills.length === 0 && <p className="text-sm text-muted-foreground">Your library is empty.</p>}
      {skills.map((s) => (
        <Row
          key={s.name}
          title={s.name}
          description={[s.description, s.source && `Brought in from ${s.source}`].filter(Boolean).join(" · ") || undefined}
        >
          <RemoveFromLibraryButton name={s.name} />
        </Row>
      ))}
      <div className="pt-1">
        {/* Mounts its dialog (and the scan) only while open. */}
        <ImportButton />
      </div>
    </Section>
  )
}

/** `children`: the Composio block (passed in by the panel, so it never imports this file back). */
export function ConnectedToolsSection({ children }: { children?: React.ReactNode }) {
  return (
    <Section id="tools" title="Connected tools">
      <Row
        title="Google, GitHub, chats and more"
        description="The accounts and apps your assistant can read from. Set them up on their own page."
      >
        <Button asChild variant="outline" size="sm">
          <Link href="/system/connectors">Open Connected tools</Link>
        </Button>
      </Row>
      {children}
    </Section>
  )
}

/** What Preferences shows about one company: names and folders only, no AgentCard. */
export type PreferencesCompany = {
  id: string
  name: string
  /** Shown with ~ for the home folder. */
  folder: string
  kind: AgentKind
  removable: boolean
  canBackup: boolean
}

const KIND_LABEL: Record<AgentKind, string> = {
  "command-set": "Company",
  external: "Your own folder",
  pipeline: "Built in",
  "report-log": "Built in",
}

export function CompaniesSection({
  dataDir,
  dataDirShown,
  companies,
}: {
  dataDir: string
  dataDirShown: string
  companies: PreferencesCompany[]
}) {
  return (
    <Section id="companies" title="Companies & storage">
      <Row
        title={`Alacrán keeps its settings, chats and skills library in ${dataDirShown}`}
        description="Each company is a folder of its own, listed below."
      >
        <CopyButton text={dataDir} />
      </Row>
      {companies.length === 0 && <p className="text-sm text-muted-foreground">No companies yet.</p>}
      {companies.map((c) => (
        <Row key={c.id} title={c.name} description={`${c.folder} · ${KIND_LABEL[c.kind]}`}>
          <div className="flex items-start gap-2">
            <Button asChild variant="outline" size="sm">
              <Link href={`/c/${encodeURIComponent(c.id)}/chat`}>Open</Link>
            </Button>
            {c.removable && <RemoveCompanyButton id={c.id} name={c.name} label="Remove from Alacrán" />}
          </div>
        </Row>
      ))}
    </Section>
  )
}

type BackupStates = Record<string, string | null | false>

/**
 * Whether each company is backed up costs a git call per company, so it is asked once, from here,
 * when the section first comes into view or "Check" is pressed — never while the page renders.
 */
export function BackupSection({ companies }: { companies: { id: string; name: string }[] }) {
  const ref = useRef<HTMLDivElement>(null)
  const started = useRef(false)
  const [states, setStates] = useState<BackupStates | null>(null)
  const [checking, setChecking] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const ids = companies.map((c) => c.id).join("\n")

  const check = useCallback(async () => {
    // Strict Mode runs effects twice, and the observer and the button can both fire: ask once.
    if (started.current || !ids) return
    started.current = true
    setChecking(true)
    setMessage(null)
    const result = await getBackupStates(ids.split("\n")).catch(() => ({ ok: false as const, message: "Couldn't check right now." }))
    setChecking(false)
    if (result.ok) setStates(result.states)
    else {
      setMessage(result.message)
      started.current = false
    }
  }, [ids])

  useEffect(() => {
    const el = ref.current
    if (!el || typeof IntersectionObserver === "undefined") return
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        observer.disconnect()
        void check()
      }
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [check])

  return (
    <Section id="backup" title="Backup to GitHub">
      <div ref={ref} className="space-y-2.5">
        <p className="text-sm text-muted-foreground">
          A private copy of each company on GitHub, so you can bring it back on another computer.
        </p>
        {companies.length === 0 && <p className="text-sm text-muted-foreground">No companies to back up yet.</p>}
        {companies.length > 0 && !states && (
          <Row title={checking ? "Checking your companies…" : "See which companies are backed up"}>
            <Button type="button" variant="outline" size="sm" onClick={() => void check()} disabled={checking}>
              {checking ? "Checking…" : "Check"}
            </Button>
          </Row>
        )}
        {message && <p className="text-xs text-destructive">{message}</p>}
        {states &&
          companies.map((c) => {
            const s = states[c.id]
            return (
              <Row
                key={c.id}
                title={c.name}
                description={
                  typeof s === "string" ? "Backed up" : s === null ? "Not backed up yet" : s === false ? "Couldn't tell" : undefined
                }
              >
                <BackupCompanyButton
                  agentId={c.id}
                  companyName={c.name}
                  initialRemoteUrl={s === false || s === undefined ? undefined : s}
                  // A push to an existing remote may report no URL; it is still backed up.
                  onBackedUp={(url) => setStates((prev) => ({ ...prev, [c.id]: url ?? (typeof s === "string" ? s : "") }))}
                />
              </Row>
            )
          })}
      </div>
    </Section>
  )
}
