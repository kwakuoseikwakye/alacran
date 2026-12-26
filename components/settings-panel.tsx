"use client"

import { useEffect, useState } from "react"
import { scrollToHash } from "@/lib/scroll-to-hash"
import { RefreshCw, ExternalLink, RotateCcw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { SectionTabs, type SectionTab } from "@/components/section-tabs"
/** The groups Preferences is sorted into, in page order. */
export const SECTIONS: SectionTab[] = [
  { id: "profile", label: "Profile & language", group: "You" },
  { id: "ai", label: "AI agents", group: "AI" },
  { id: "skills", label: "Skills library", group: "AI" },
  { id: "tools", label: "Connected tools", group: "AI" },
  { id: "companies", label: "Companies & storage", group: "Your data" },
  { id: "backup", label: "Backup to GitHub", group: "Your data" },
  { id: "updates", label: "Updates", group: "App" },
  { id: "about", label: "Help & about", group: "App" },
  { id: "advanced", label: "Advanced", group: "App" },
]
import { CommandLine } from "@/components/copy-button"
import {
  Section,
  Row,
  AiAgentsSection,
  SkillsLibrarySection,
  ConnectedToolsSection,
  CompaniesSection,
  BackupSection,
  type PreferencesCompany,
} from "@/components/settings-sections"
import type { ToolStatus } from "@/lib/connect/connect-status-impl"
import type { LibrarySkill } from "@/lib/skills/library"
import { PersonaForm } from "@/components/assistant/persona-setup"
import type { VoiceSettingsView } from "@/lib/voice/settings-impl"
import { DictationSettingsRow } from "@/components/os/settings/dictation-row"
import { ScriptsRow } from "@/components/os/settings/scripts-row"
import { ComposioSection } from "@/components/os/settings/composio-section"
import type { ComposioSettingsView } from "@/lib/composio/settings-impl"
import { readAdvancedMode, setAdvancedMode } from "@/components/advanced-only"
import { desktopLogin } from "@/lib/desktop-login"
import { checkForUpdatesNow, performUpdate, restartApp } from "@/lib/updates/update-actions"
import { waitForServerThenReload } from "@/lib/updates/wait-for-server-then-reload"
import { desktopUpdater, type DesktopUpdater } from "@/lib/updates/desktop-updater"
import { RELEASE_PAGE_URL } from "@/lib/updates/fetch-latest-release-impl"
import { openChangelogModal } from "@/lib/updates/changelog-event"
import { copyText } from "@/lib/copy-text"
import type { ManualCheckResult } from "@/lib/updates/check-for-updates-now-impl"


/** The card-order flag v50's drag-and-drop grid writes — a per-browser
 *  localStorage value with no other UI path to clear it. */
const CARD_ORDER_KEY = "alacran-card-order"

function UpdatesSection({ currentVersion, canAutoUpdate }: { currentVersion: string; canAutoUpdate: boolean }) {
  const [pending, setPending] = useState(false)
  const [result, setResult] = useState<ManualCheckResult | null>(null)
  const [updatePhase, setUpdatePhase] = useState<"idle" | "updating" | "restarting" | "error">("idle")
  const [updateError, setUpdateError] = useState<{ message: string; manualCommand?: string } | null>(null)
  // Runtime-only, so it cannot be a prop: the mac shell publishes its updater
  // on window after the server has already rendered. See desktop-updater.ts.
  const [desktop, setDesktop] = useState<DesktopUpdater | null>(null)
  const [percent, setPercent] = useState<number | null>(null)
  useEffect(() => setDesktop(desktopUpdater()), [])

  async function check() {
    setPending(true)
    try {
      setResult(await checkForUpdatesNow())
    } finally {
      setPending(false)
    }
  }

  async function updateAndRestart() {
    setUpdatePhase("updating")
    setUpdateError(null)

    // On mac the whole update lives in the shell: it downloads the .zip its
    // own release manifest names, swaps the bundle and relaunches. Nothing
    // here restarts the server or reloads the page, because the process this
    // page is running in is the one going away.
    if (desktop) {
      const stop = desktop.onProgress(setPercent)
      const outcome = await desktop.install()
      stop()
      if (!outcome.ok) {
        setUpdatePhase("error")
        setUpdateError({ message: outcome.error ?? "The update could not be downloaded." })
        return
      }
      setUpdatePhase("restarting")
      return
    }

    const outcome = await performUpdate()
    if (!outcome.ok) {
      setUpdatePhase("error")
      setUpdateError({ message: outcome.message, manualCommand: outcome.manualCommand })
      return
    }
    setUpdatePhase("restarting")
    void restartApp()
    void waitForServerThenReload()
  }

  return (
    <Section
      id="updates"
      title="Updates"
    >
        <Row
          title={`You're on version ${currentVersion}`}
          description={result?.checked === true && !result.available ? "Up to date" : undefined}
        >
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => openChangelogModal()}>
              What&apos;s new
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={check} disabled={pending}>
              <RefreshCw className={`size-3.5 ${pending ? "animate-spin" : ""}`} />
              {pending ? "Checking…" : "Check for updates"}
            </Button>
          </div>
        </Row>

        {result?.checked === false && result.reason === "disabled" && (
          <p className="text-xs text-muted-foreground">
            Update checks only run in a packaged build, not this development server.
          </p>
        )}
        {result?.checked === false && result.reason === "offline" && (
          <p className="text-xs text-destructive">Couldn&apos;t reach the update server. Check your connection and try again.</p>
        )}
        {result?.checked === true && result.available && updatePhase !== "restarting" && (
          <div className="space-y-2 rounded-md border border-border bg-background/60 p-3 text-sm">
            <p>
              Version <span className="font-semibold">{result.latestVersion}</span> is available.
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <Button type="button" size="sm" onClick={() => openChangelogModal()}>
                Update app
              </Button>
              {(canAutoUpdate || desktop) && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={updateAndRestart}
                  disabled={updatePhase === "updating"}
                >
                  {updatePhase === "updating"
                    ? percent === null
                      ? "Downloading & installing…"
                      : `Downloading ${percent}%…`
                    : "Direct update & restart"}
                </Button>
              )}
              {/* Kept as a secondary way out for anyone whose install cannot
                  replace itself, but it is no longer the only offer on mac. */}
              <a
                className="inline-flex items-center gap-1 text-xs text-primary underline-offset-4 hover:underline"
                href={RELEASE_PAGE_URL}
                target="_blank"
                rel="noreferrer"
              >
                Download it <ExternalLink className="size-3" />
              </a>
            </div>
            {updatePhase === "error" && updateError && (
              <div className="space-y-1.5 text-xs text-destructive">
                <span>{updateError.message}</span>
                {updateError.manualCommand && <CommandLine command={updateError.manualCommand} />}
              </div>
            )}
          </div>
        )}
      {updatePhase === "restarting" && (
        <p className="text-xs text-muted-foreground">Update installed, restarting…</p>
      )}
    </Section>
  )
}

function ResetButton({ storageKey, label, doneLabel }: { storageKey: string; label: string; doneLabel: string }) {
  const [done, setDone] = useState(false)
  return (
    <Row title={label} description={done ? doneLabel : undefined}>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => {
          window.localStorage.removeItem(storageKey)
          setDone(true)
        }}
      >
        <RotateCcw className="size-3.5" /> Reset
      </Button>
    </Row>
  )
}

/**
 * The one switch that turns the terminal-literate half of the app back on.
 *
 * Everything it reveals — a company's More settings, folder paths, command
 * names — is either meaningless or actively confusing to someone who has
 * never used a terminal, which is who this app is for now.
 */
function AdvancedModeSection({ scripts }: { scripts: boolean }) {
  // On until the browser says otherwise (readAdvancedMode: unset means on), so
  // the switch does not render off for a frame and then flip on.
  const [on, setOn] = useState(true)
  useEffect(() => setOn(readAdvancedMode()), [])

  return (
    // Old links to #local still land here.
    <Section id="advanced" alias="local" title="Advanced">
      <p className="text-sm text-muted-foreground">
        Shows the extra controls: a company&apos;s More settings (the Google accounts it reads,
        its own Notion, and packs), where each company&apos;s folder is, and the command behind a suggested job. It is on
        unless you turn it off, and a new install that goes through the welcome screens starts with it off.
        Nothing here is needed for day-to-day use, and switching it never changes what your companies can do.
      </p>
      <Row title="Advanced mode" description={on ? "On" : "Off"}>
        <Switch
          checked={on}
          onCheckedChange={(checked) => {
            setOn(checked)
            setAdvancedMode(checked)
          }}
          aria-label="Advanced mode"
        />
      </Row>
      {/* Shown whenever it is already on, so it can always be turned off. */}
      {(on || scripts) && <ScriptsRow initial={scripts} />}
      <LaunchAtLoginRow />
      <ResetButton
        storageKey={CARD_ORDER_KEY}
        label="Reset company order"
        doneLabel="Done — the Companies page uses its default order again."
      />
    </Section>
  )
}

export function SettingsPanel({
  currentVersion,
  canAutoUpdate,
  voice,
  composio = { enabled: false, hasKey: false, accounts: {}, chosen: {} },
  aiStatuses = [],
  librarySkills = [],
  dataDir = "",
  dataDirShown = "",
  companyList = [],
  scripts = false,
}: {
  currentVersion: string
  canAutoUpdate: boolean
  /** The view, never the settings: only its persona is used here (Profile & language). */
  voice: VoiceSettingsView
  /** Also a view: `hasKey`, never the key. */
  composio?: ComposioSettingsView
  /** From the memoized probe on the page; the panel never probes on render. */
  aiStatuses?: ToolStatus[]
  librarySkills?: LibrarySkill[]
  dataDir?: string
  dataDirShown?: string
  companyList?: PreferencesCompany[]
  /** Whether "Scripts can open chats" is on; never its key. */
  scripts?: boolean
}) {
  // A link to #about from a chat (dictation's reset), or a hash change on this page: the sections
  // scroll in an inner container, so the browser's own jump doesn't land.
  // After a frame, so the router's own scroll-on-navigate has already run.
  useEffect(() => {
    const go = () => requestAnimationFrame(() => scrollToHash(window, document))
    go()
    window.addEventListener("hashchange", go)
    return () => window.removeEventListener("hashchange", go)
  }, [])

  return (
    <div className="preferences-native">
      {/* Plain anchors, sticky. No state, no router, and the browser's own
          back button keeps working. */}
      <SectionTabs className="preferences-toolbar" items={SECTIONS} />

      <div className="preferences-content">
        {/* The same form first run shows. It is here so
            the answers are changeable afterwards — v72's rule is that a thing
            already in use must stay reachable, and a name you can set once and
            never edit is the same trap from the other end. */}
        {/* Old links to #assistant still land here. */}
        <Section id="profile" alias="assistant" title="Profile & language">
          <p className="text-sm text-muted-foreground">
            What you call each other and the languages you each speak. Used by
            &ldquo;Ask&rdquo; on any company.
          </p>
          <PersonaForm initial={voice.persona} submitLabel="Save" />
        </Section>

        <AiAgentsSection initial={aiStatuses} />
        <SkillsLibrarySection skills={librarySkills} />
        <ConnectedToolsSection>
          <ComposioSection initial={composio} />
        </ConnectedToolsSection>
        <CompaniesSection dataDir={dataDir} dataDirShown={dataDirShown} companies={companyList} />
        <BackupSection companies={companyList.filter((c) => c.canBackup)} />

        <UpdatesSection currentVersion={currentVersion} canAutoUpdate={canAutoUpdate} />

        {/* Old links to #voice (the dictation messages' reset link among them) land here. */}
        <Section id="about" alias="voice" title="Help & about">
          <p className="text-sm text-muted-foreground">
            Version {currentVersion} · no account, no telemetry. Your companies&apos; files stay on this
            computer; when you ask something, the relevant part is sent to the AI you&apos;ve connected so it can
            answer.
          </p>
          <div className="flex flex-wrap gap-2 pt-1">
            <Button asChild variant="outline" size="sm">
              <a href="https://github.com/kwakuoseikwakye/alacran" target="_blank" rel="noopener noreferrer">
                Source on GitHub (MIT licence) <ExternalLink className="size-3.5" />
              </a>
            </Button>
          </div>
          <CopySupportDetails version={currentVersion} />
          <DictationSettingsRow />
        </Section>

        <AdvancedModeSection scripts={scripts} />
      </div>
    </div>
  )
}

/**
 * There was no help path in the app at all. This gives a stuck user something
 * useful to paste into a message: what they're running and where, nothing
 * about their companies or files.
 */
function CopySupportDetails({ version }: { version: string }) {
  const [copied, setCopied] = useState(false)
  async function copy() {
    const details = [
      `Alacrán ${version}`,
      `System: ${navigator.userAgent}`,
      `Advanced mode: ${readAdvancedMode() ? "on" : "off"}`,
      `Page: ${window.location.pathname}`,
      `Time: ${new Date().toISOString()}`,
    ].join("\n")
    setCopied(await copyText(details))
  }
  return (
    <div className="space-y-1 pt-2">
      <p className="text-sm text-muted-foreground">
        Stuck? Copy these details and send them with your question. They say which version you&apos;re running and
        on what, and nothing about your companies.
      </p>
      <Button type="button" variant="outline" size="sm" onClick={() => void copy()}>
        {copied ? "Copied" : "Copy details for support"}
      </Button>
    </div>
  )
}

/**
 * Scheduled jobs only run while Alacrán is open, and people quit apps at night.
 * Shown only inside a mac shell that has the bridge — detected in an effect,
 * because reading `window` during render mismatches hydration.
 */
function LaunchAtLoginRow() {
  const [available, setAvailable] = useState(false)
  const [on, setOn] = useState(false)
  useEffect(() => {
    const login = desktopLogin()
    if (!login) return
    setAvailable(true)
    login.get().then(setOn).catch(() => setAvailable(false))
  }, [])
  if (!available) return null
  return (
    <Row title="Open Alacrán when you log in" description="Scheduled jobs only run while Alacrán is open.">
      <Switch
        checked={on}
        onCheckedChange={(checked) => {
          const login = desktopLogin()
          if (!login) return
          setOn(checked)
          login.set(checked).then(setOn).catch(() => setOn(!checked))
        }}
        aria-label="Open Alacrán when you log in"
      />
    </Row>
  )
}
