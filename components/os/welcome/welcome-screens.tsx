"use client"

import React, { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { ArrowLeft, Check, Loader2, RefreshCw } from "lucide-react"
import { AlacranMark } from "@/components/alacran-mark"
import { AddCompanyForm, type OnboardingTab } from "@/components/add-company-form"
import { InstallButton, SignInButton } from "@/components/connect-panel"
import { ImportDialog } from "@/components/os/import/import-dialog"
import { NewBotDialog } from "@/components/os/bots/new-bot-dialog"
import { summaryText } from "@/components/os/import/import-helpers"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { AI_EXECUTORS, canChat, type AiExecutorId } from "@/lib/ai-executors"
import { seedSimpleModeForFreshInstall } from "@/lib/advanced-mode"
import { createCompanyFromTemplate } from "@/lib/create-company-from-template"
import { recheckConnectStatus } from "@/lib/connect/connect-actions"
import { readinessOf } from "@/lib/executor-readiness"
import { scanThisMacAction } from "@/lib/import/actions"
import type { ScanResult } from "@/lib/import/scan"
import { updateBot } from "@/lib/bots/actions"
import { dismissFirstRunGuide } from "@/lib/os/first-run-actions"
import { MAX_NAME } from "@/lib/os/departments/rules"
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

/** Each screen's heading takes focus on arrival, so a keyboard or screen-reader user lands on it. */
function Frame({ title, intro, back, children }: { title: string; intro: string; back?: string; children: React.ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => heading.current?.focus(), [])
  return (
    <section className="a-rise mx-auto w-full max-w-md space-y-5 px-4 py-10 text-center">
      {back ? (
        <Link href={back} className="inline-flex items-center gap-1 self-start text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="h-4 w-4" aria-hidden />
          Back
        </Link>
      ) : null}
      <AlacranMark className="mx-auto w-14" priority />
      <div className="space-y-2">
        <h1 ref={heading} tabIndex={-1} className="font-display text-2xl font-bold outline-none">
          {title}
        </h1>
        <p className="text-sm text-muted-foreground">{intro}</p>
      </div>
      <div className="space-y-4 text-left">{children}</div>
    </section>
  )
}

const chatCapable = (id: string) => id in AI_EXECUTORS && canChat(AI_EXECUTORS[id as AiExecutorId])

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
      setTools((await recheckConnectStatus()).aiExecutors)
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
    <Frame title="Welcome to Alacrán" intro="Your company's memory, on your own computer. First, the AI that does the thinking.">
      <div className="space-y-2" aria-live="polite">
        {tools === null && !failed ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            Looking for AI on this computer…
          </p>
        ) : null}
        {failed ? <p className="text-sm text-destructive" role="alert">Couldn&apos;t check this computer just now. Press Check again to retry.</p> : null}
        {rows.map((t) => (
          <div key={t.id} className="space-y-2 rounded-lg border border-border p-3">
            <div className="flex items-center justify-between gap-3">
              <span className="font-medium">{t.label}</span>
              {t.connected ? (
                <span className="flex items-center gap-1 text-sm text-success"><Check className="h-4 w-4" aria-hidden />Ready</span>
              ) : (
                <span className="text-sm text-muted-foreground">Needs you to sign in</span>
              )}
            </div>
            {t.connected ? null : <SignInButton executorId={t.id} />}
          </div>
        ))}
        {tools !== null && !anyReady && !claudeListed ? (
          <div className="space-y-2 rounded-lg border border-border p-3">
            <div className="flex items-center justify-between gap-3">
              <span className="font-medium">Claude Code</span>
              <span className="text-sm text-muted-foreground">Not installed</span>
            </div>
            <p className="text-sm text-muted-foreground">One button installs it. Then you sign in with your Claude account.</p>
            <InstallButton id="claude-code" onDone={() => void refresh()} />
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
        <div className="space-y-2 rounded-lg border border-border p-3">
          <p className="font-medium">Bring in what you already have</p>
          {imported ? (
            <p className="flex items-center gap-1.5 text-sm text-success" role="status"><Check className="h-4 w-4" aria-hidden />{imported}</p>
          ) : (
            <p className="text-sm text-muted-foreground">{found}</p>
          )}
          <Button type="button" size="sm" variant="outline" onClick={() => setImportOpen(true)}>
            {imported ? "Bring in more" : "Bring them in"}
          </Button>
          {importOpen ? <ImportDialog open onOpenChange={setImportOpen} onImported={(summary) => setImported(summaryText(summary))} /> : null}
        </div>
      ) : null}

      <div className="flex flex-col items-center gap-3 pt-2">
        {anyReady ? (
          <Button asChild><Link href="/welcome?step=2">Next</Link></Button>
        ) : (
          <Link href="/welcome?step=2" className="text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground">
            Skip for now
          </Link>
        )}
        {!anyReady ? <p className="text-center text-xs text-muted-foreground">You can set up your company now and connect the AI later.</p> : null}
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
      router.push(`/welcome?step=3&company=${encodeURIComponent(result.companyId)}`)
      return // stay busy while the next screen opens
    }
    setBusy(false)
    setError(result.message)
  }

  function added(company: RegisteredCompany) {
    setDialogTab(null)
    // A folder the app only opens has no bots to name.
    router.push(company.kind === "external" ? "/" : `/welcome?step=3&company=${encodeURIComponent(company.id)}`)
  }

  return (
    <Frame title="What's your company called?" intro="Everything Alacrán learns about it is kept in one private folder on this computer." back="/welcome?step=1">
      <form onSubmit={create} className="space-y-4">
        <div className="space-y-1">
          <label htmlFor="welcome-company-name" className="text-sm font-medium">Company name</label>
          <Input
            id="welcome-company-name"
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
              <button
                key={c}
                type="button"
                aria-pressed={chip === c}
                onClick={() => setChip(chip === c ? null : c)}
                className={`rounded-full border px-3 py-1 text-sm transition-colors ${chip === c ? "border-foreground bg-foreground text-background" : "border-border hover:border-muted-foreground"}`}
              >
                {c}
              </button>
            ))}
          </div>
        </fieldset>
        {error ? <p id="welcome-company-error" className="text-sm text-destructive" role="alert">{error}</p> : null}
        <Button type="submit" className="w-full" disabled={busy}>
          {busy ? "Creating…" : "Create company"}
        </Button>
      </form>
      <p className="text-center text-sm">
        <button type="button" className="text-muted-foreground underline underline-offset-4 hover:text-foreground" onClick={() => setDialogTab("adopt")}>
          I already have a company folder
        </button>
        {" · "}
        <button type="button" className="text-muted-foreground underline underline-offset-4 hover:text-foreground" onClick={() => setDialogTab("restore")}>
          Restore from GitHub
        </button>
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
              onSuccess={added}
              refreshOnSuccess={false}
              onCancel={() => setDialogTab(null)}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </Frame>
  )
}

/* ---------------------------------------------------------------- screen 3 */

export function BotScreen({
  companyId,
  companyName,
  botSlug,
  initialName,
  takenColors = [],
}: {
  companyId: string
  companyName: string
  /** The company's bots' colours, so a template's colour isn't reused. */
  takenColors?: string[]
  /** The company's first bot: an adopted folder's bots/ may hold no "assistant". */
  botSlug: string
  initialName: string
}) {
  const router = useRouter()
  const [name, setName] = useState(initialName)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [gallery, setGallery] = useState(false)

  async function start(keepName = false) {
    setBusy(true)
    setError(null)
    const result = await startChatting({ companyId, botSlug, initialName, name, keepName }, { updateBot, dismissFirstRunGuide })
    if (result.ok) {
      router.push(result.href)
      return
    }
    setBusy(false)
    setError(result.message)
  }

  return (
    <Frame
      title="Meet your first bot"
      intro={`Your main point of contact for ${companyName}. You can add more bots — sales, marketing, hiring — any time.`}
    >
      <div aria-hidden className="mx-auto grid size-11 place-items-center rounded-full bg-primary text-lg font-bold text-primary-foreground">
        {(name.trim().charAt(0) || initialName.charAt(0) || "A").toUpperCase()}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void start()
        }}
        className="space-y-4"
      >
        <div className="space-y-1">
          <label htmlFor="welcome-bot-name" className="text-sm font-medium">Name</label>
          <Input
            id="welcome-bot-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            aria-required
            maxLength={MAX_NAME}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "welcome-bot-error" : undefined}
          />
        </div>
        {error ? (
          // Never a dead end: the name can wait, the chat can't.
          <div id="welcome-bot-error" role="alert" className="space-y-2 text-sm">
            <p className="text-destructive">{error}</p>
            <p className="flex flex-wrap gap-x-3 gap-y-1">
              <button type="button" className="underline underline-offset-4" onClick={() => void start(true)} disabled={busy}>
                Keep the name &ldquo;{initialName}&rdquo; and start chatting
              </button>
              <Link href="/" className="text-muted-foreground underline underline-offset-4 hover:text-foreground">Go to your companies</Link>
            </p>
          </div>
        ) : null}
        <Button type="submit" className="w-full" disabled={busy}>
          {busy ? "Opening…" : "Start chatting"}
        </Button>
      </form>
      <p className="text-center text-sm">
        <button type="button" className="text-muted-foreground underline underline-offset-4 hover:text-foreground" onClick={() => setGallery(true)} disabled={busy}>
          Or start from a template instead
        </button>
      </p>
      {/* Creating from here also retires the first-run guide, as Start chatting does. */}
      <NewBotDialog
        companyId={companyId}
        open={gallery}
        takenColors={takenColors}
        onOpenChange={(o) => setGallery(o)}
        onCreated={() => dismissFirstRunGuide(companyId).catch(() => null)}
      />
    </Frame>
  )
}
