"use client"

import React, { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { ArrowLeft, Check, FolderLock, Loader2, MessageCircle, RefreshCw, ShieldCheck, Sparkles } from "lucide-react"
import { AlacranMark } from "@/components/alacran-mark"
import { AddCompanyForm, type OnboardingTab } from "@/components/add-company-form"
import { BrandIcon } from "@/components/brand-icon"
import { InstallButton, SignInButton, TOOL_BRAND } from "@/components/connect-panel"
import { ImportDialog } from "@/components/os/import/import-dialog"
import { summaryText } from "@/components/os/import/import-helpers"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { AI_EXECUTORS, canChat, type AiExecutorId } from "@/lib/ai-executors"
import { seedSimpleModeForFreshInstall } from "@/lib/advanced-mode"
import { createCompanyFromTemplate } from "@/lib/create-company-from-template"
import { recheckAiExecutors } from "@/lib/connect/connect-actions"
import { readinessOf } from "@/lib/executor-readiness"
import { scanThisMacAction } from "@/lib/import/actions"
import type { ScanResult } from "@/lib/import/scan"
import { dismissFirstRunGuide } from "@/lib/os/first-run-actions"
import type { ToolStatus } from "@/lib/connect/connect-status-impl"
import type { RegisteredCompany } from "@/lib/companies-registry"
import {
  WELCOME_CHIPS,
  NAME_MISSING_TEXT,
  createWelcomeCompany,
  once,
  sourcesLine,
  startChatting,
  type WelcomeChip,
} from "@/lib/welcome/steps"

const chatCapable = (id: string) => id in AI_EXECUTORS && canChat(AI_EXECUTORS[id as AiExecutorId])

/** The three things the first run does, in order. The third is the chat it ends in. */
const STEPS = ["Your AI", "Your company", "Your first chat"]

/**
 * The first run uses the whole window: what Alacrán is on the left, the one
 * thing to do now on the right. Each screen's heading takes focus on arrival,
 * so a keyboard or screen-reader user lands on it.
 */
function Frame({ step, title, intro, back, aside, children }: { step: 1 | 2; title: string; intro: string; back?: string; aside: React.ReactNode; children: React.ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => heading.current?.focus(), [])
  return (
    <section className="welcome a-rise">
      <aside className="welcome-aside">
        <p className="welcome-brand">
          <AlacranMark className="w-10" />
          <span>Alacrán</span>
        </p>
        {aside}
      </aside>
      <div className="welcome-task">
        <ol className="welcome-steps" aria-label="Setting up">
          {STEPS.map((label, i) => (
            <li key={label} aria-current={i + 1 === step ? "step" : undefined} data-done={i + 1 < step ? "" : undefined}>
              <span aria-hidden>{i + 1 < step ? <Check /> : i + 1}</span>
              {label}
            </li>
          ))}
        </ol>
        {back ? (
          <Link href={back} className="welcome-back">
            <ArrowLeft className="h-4 w-4" aria-hidden />
            Back
          </Link>
        ) : null}
        <h1 ref={heading} tabIndex={-1}>{title}</h1>
        <p className="welcome-intro">{intro}</p>
        <div className="welcome-body">{children}</div>
      </div>
    </section>
  )
}

// From the registry, so admitting another AI to chat changes this sentence with it.
const CHAT_AIS = new Intl.ListFormat("en-GB", { type: "disjunction" }).format(
  Object.values(AI_EXECUTORS).filter(canChat).map((e) => e.label),
)

function Promises() {
  return (
    <>
      <p className="welcome-statement">Your company&apos;s memory, on your own computer.</p>
      <ul className="welcome-points">
        <li><FolderLock aria-hidden />Kept as plain files in a folder you own.</li>
        <li><ShieldCheck aria-hidden />No account, no cloud, no telemetry.</li>
        <li><Sparkles aria-hidden />Runs on the AI you already have: {CHAT_AIS}.</li>
      </ul>
    </>
  )
}

/* ---------------------------------------------------------------- screen 1 */

export function AgentsScreen() {
  // Reaching this screen means no company exists: the only "this install is new" signal there is.
  useEffect(() => seedSimpleModeForFreshInstall(), [])

  const [tools, setTools] = useState<ToolStatus[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [checking, setChecking] = useState(false)
  const inFlight = useRef(false)
  const refresh = useCallback(async () => {
    if (inFlight.current) return
    inFlight.current = true
    setChecking(true)
    setFailed(false)
    try {
      // recheck, not the memoized read: this fires when someone comes back from installing.
      setTools(await recheckAiExecutors())
    } catch {
      setFailed(true)
    } finally {
      inFlight.current = false
      setChecking(false)
    }
  }, [])
  useEffect(() => {
    void refresh()
    const onFocus = () => {
      if (document.visibilityState === "visible") void refresh()
    }
    window.addEventListener("focus", onFocus)
    document.addEventListener("visibilitychange", onFocus)
    return () => {
      window.removeEventListener("focus", onFocus)
      document.removeEventListener("visibilitychange", onFocus)
    }
  }, [refresh])

  const [scan, setScan] = useState<ScanResult | null>(null)
  const [importOpen, setImportOpen] = useState(false)
  const [imported, setImported] = useState<string | null>(null)
  const scanned = useRef(false)
  // A real scan of the home folder: once per mount, Strict Mode included.
  useEffect(() => once(scanned, () => void scanThisMacAction().then(setScan, () => setScan(null))), [])
  const found = scan ? sourcesLine(scan.sources) : ""

  const rows = (tools ?? []).filter((t) => chatCapable(t.id) && readinessOf(t) !== "not-installed")
  const anyReady = rows.some((t) => t.connected)
  const claudeListed = rows.some((t) => t.id === "claude-code")

  return (
    <Frame step={1} title="Welcome to Alacrán" intro="First, the AI that does the thinking. Alacrán uses one that is already on this computer." aside={<Promises />}>
      <div className="welcome-list" aria-live="polite">
        {tools === null && !failed ? (
          <p className="welcome-note">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            Looking for AI on this computer…
          </p>
        ) : null}
        {failed ? <p className="text-sm text-destructive" role="alert">Couldn&apos;t check this computer just now. Press Check again to retry.</p> : null}
        {rows.map((t) => {
          const brand = TOOL_BRAND[t.id]
          return (
            <div key={t.id} className="welcome-row">
              <span className="welcome-row-mark" aria-hidden>{brand ? <BrandIcon id={brand} tone="brand" className="size-5" /> : t.label.charAt(0)}</span>
              <span className="welcome-row-name">{t.label}</span>
              {t.connected ? (
                <span className="welcome-row-state text-success"><Check className="h-4 w-4" aria-hidden />Ready</span>
              ) : (
                <span className="welcome-row-state">Needs you to sign in</span>
              )}
              {t.connected ? null : <div className="welcome-row-more"><SignInButton executorId={t.id} /></div>}
            </div>
          )
        })}
        {tools !== null && !anyReady && !claudeListed ? (
          <div className="welcome-row">
            <span className="welcome-row-mark" aria-hidden><BrandIcon id="claude" tone="brand" className="size-5" /></span>
            <span className="welcome-row-name">Claude Code</span>
            <span className="welcome-row-state">Not installed</span>
            <div className="welcome-row-more">
              <p className="text-sm text-muted-foreground">One button installs it. Then you sign in with your Claude account.</p>
              <InstallButton id="claude-code" onDone={() => void refresh()} />
            </div>
          </div>
        ) : null}
        {tools !== null && !anyReady ? (
          <p className="text-xs text-muted-foreground">
            Claude Code needs a paid Claude plan (Pro is about $20 a month).{" "}
            <a href="https://claude.com/pricing" target="_blank" rel="noreferrer" className="underline underline-offset-4">See Claude plans</a>
          </p>
        ) : null}
        {tools !== null || failed ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">Just installed or signed in?</p>
            <Button type="button" size="sm" variant="outline" onClick={() => void refresh()} disabled={checking}>
              <RefreshCw className={`h-3.5 w-3.5 ${checking ? "animate-spin" : ""}`} aria-hidden />
              {checking ? "Checking…" : "Check again"}
            </Button>
          </div>
        ) : null}
      </div>

      {found ? (
        <div className="welcome-row">
          <p className="welcome-row-name">Bring in what you already have</p>
          <div className="welcome-row-more">
            {imported ? (
              <p className="flex items-center gap-1.5 text-sm text-success" role="status"><Check className="h-4 w-4" aria-hidden />{imported}</p>
            ) : (
              <p className="text-sm text-muted-foreground">{found}</p>
            )}
            <Button type="button" size="sm" variant="outline" onClick={() => setImportOpen(true)}>
              {imported ? "Bring in more" : "Bring them in"}
            </Button>
          </div>
          {importOpen ? <ImportDialog open onOpenChange={setImportOpen} onImported={(summary) => setImported(summaryText(summary))} /> : null}
        </div>
      ) : null}

      <div className="welcome-next">
        {anyReady ? (
          <Button asChild size="lg"><Link href="/welcome?step=2">Next</Link></Button>
        ) : (
          <>
            <Link href="/welcome?step=2" className="text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground">
              Skip for now
            </Link>
            <p className="text-xs text-muted-foreground">You can set up your company now and connect the AI later.</p>
          </>
        )}
      </div>
    </Frame>
  )
}

/* ---------------------------------------------------------------- screen 2 */

export function CompanyScreen({ homeDir }: { homeDir: string }) {
  useEffect(() => seedSimpleModeForFreshInstall(), [])
  const router = useRouter()
  const [name, setName] = useState("")
  const [chip, setChip] = useState<WelcomeChip | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [dialogTab, setDialogTab] = useState<OnboardingTab | null>(null)

  async function create(e: React.FormEvent) {
    e.preventDefault()
    // Said, not just a disabled button: Enter on an empty field used to do nothing at all.
    if (!name.trim()) return setError(NAME_MISSING_TEXT)
    setBusy(true)
    setError(null)
    const result = await createWelcomeCompany({ name, chip, homeDir }, createCompanyFromTemplate)
    if (result.ok) {
      router.push(await startChatting(result.companyId, { dismissFirstRunGuide }))
      return // stay busy while the chat opens
    }
    setBusy(false)
    setError(result.message)
  }

  async function added(company: RegisteredCompany) {
    setDialogTab(null)
    // A folder the app only opens has no assistant to talk to.
    router.push(company.kind === "external" ? "/" : await startChatting(company.id, { dismissFirstRunGuide }))
  }

  const shown = name.trim()
  return (
    <Frame
      step={2}
      title="What's your company called?"
      intro="Everything Alacrán learns about it is kept in one private folder on this computer."
      back="/welcome?step=1"
      aside={
        <>
          {/* What they are making, as they name it. */}
          <div className="welcome-preview" aria-hidden>
            <span className="welcome-preview-glyph">{shown ? shown.charAt(0).toUpperCase() : <AlacranMark className="w-6" />}</span>
            <p className="welcome-preview-name" data-empty={shown ? undefined : ""}>{shown || "Your company"}</p>
            <p className="welcome-preview-kind">{chip && chip !== "Other" ? chip : "Your first company"}</p>
          </div>
          <ul className="welcome-points">
            <li><Sparkles aria-hidden />It starts with ready-made skills. You can add more later.</li>
            <li><MessageCircle aria-hidden />Then its assistant opens, ready for your first question.</li>
          </ul>
        </>
      }
    >
      <form onSubmit={create} className="space-y-5">
        <div className="space-y-1.5">
          <label htmlFor="welcome-company-name" className="text-sm font-medium">Company name</label>
          <Input
            id="welcome-company-name"
            className="h-11 text-base"
            value={name}
            onChange={(e) => {
              setName(e.target.value)
              setError(null)
            }}
            placeholder="e.g. Ama's Catering"
            aria-required
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "welcome-company-error" : undefined}
          />
        </div>
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">What kind of business? <span className="font-normal text-muted-foreground">(optional)</span></legend>
          <div className="flex flex-wrap gap-2">
            {WELCOME_CHIPS.map((c) => (
              <button key={c} type="button" aria-pressed={chip === c} onClick={() => setChip(chip === c ? null : c)} className="welcome-chip">
                {c}
              </button>
            ))}
          </div>
        </fieldset>
        {error ? <p id="welcome-company-error" className="text-sm text-destructive" role="alert">{error}</p> : null}
        <Button type="submit" size="lg" className="w-full" disabled={busy}>
          {busy ? "Creating…" : "Create company"}
        </Button>
      </form>
      <p className="welcome-other">
        Already have one?
        <button type="button" onClick={() => setDialogTab("adopt")}>Use a folder you already have</button>
        <button type="button" onClick={() => setDialogTab("restore")}>Restore from GitHub</button>
      </p>
      <Dialog open={dialogTab !== null} onOpenChange={(open) => !open && setDialogTab(null)}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] w-[calc(100vw-1.5rem)] max-w-xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{dialogTab === "restore" ? "Restore from GitHub" : "Use a folder you already have"}</DialogTitle>
            <DialogDescription>Alacrán keeps everything you already have in it.</DialogDescription>
          </DialogHeader>
          {dialogTab ? (
            <AddCompanyForm
              key={dialogTab}
              prominent
              defaultOpen
              homeDir={homeDir}
              initialTab={dialogTab}
              onSuccess={(company) => void added(company)}
              refreshOnSuccess={false}
              onCancel={() => setDialogTab(null)}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </Frame>
  )
}
