/**
 * Next.js runs register() once when the server process starts — including the
 * standalone server the packaged app launches — which is the one place in this
 * app that outlives any browser tab. That makes it the only honest home for
 * the daily-run ticker: schedules keep firing with every window closed, and
 * stop when you quit Alacrán.
 *
 * ponytail: a 60-second poll and a "HH:MM" comparison, not a cron parser.
 * Ceiling: daily-at-a-time only, minute granularity, and the app has to be
 * running (a laptop asleep at 07:00 gets its run when it wakes, not at 07:00).
 * Reach for a real cron expression or an OS-level launchd/systemd timer only
 * if someone actually needs sub-daily or app-closed runs.
 */
export async function register(): Promise<void> {
  // A positive `=== "nodejs"` guard with the import INSIDE it, not an early
  // return with the import after it. Next compiles this file for the edge
  // runtime too, substituting process.env.NEXT_RUNTIME with "edge" — which
  // makes this whole block dead code there, so webpack drops the import
  // rather than trying to bundle node:child_process for a runtime that has
  // no such thing. With the early-return shape the import sits outside the
  // dead branch and the edge build fails: every page 500s in `next dev`,
  // while `next build` passes because minification removes the unreachable
  // code before webpack complains.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { runDueSchedulesImpl } = await import("./lib/schedules/schedules-impl")
    const { autoCommitReviews } = await import("./lib/schedules/auto-commit-reviews")
    const { syncAllSharedKnowledge } = await import("./lib/sharing/shared-sync")
    const { ensureOutlookLauncher } = await import("./lib/outlook/outlook")
    const { refreshScriptAccess } = await import("./lib/scripting/access")
    const { runDueChatSends } = await import("./lib/chat/send-later")
    const { runDueRoutines } = await import("./lib/routines/run")
    // Once per launch: points `alacran-outlook` at THIS install's node and
    // script, so an app update or move never leaves every AI a dead command.
    // Writes nothing when it is already right, and never replaces a file that
    // is not ours (lib/outlook/outlook.ts).
    void ensureOutlookLauncher().catch(() => {})
    // The same for `alacran-chat`, with a new key for this launch. Nothing while "Scripts can open chats" is off.
    void refreshScriptAccess().catch(() => {})
    // Never let a bad tick take the server down: this runs unattended, forever.
    const tick = () => {
      // At Auto a finished run's diff saves itself (lib/schedules/auto-commit-reviews.ts). Swept BEFORE schedules
      // fire, because a new run retakes the before-snapshot and would bury it (v84). Starts no agent.
      void autoCommitReviews()
        .catch(() => 0)
        .then(() => runDueSchedulesImpl())
        .catch(() => {})
      // What one company shares reaches the terminal assistants of the companies
      // it shares with (lib/sharing/shared-file.ts). File reads and, only on a
      // change, one write: no AI run.
      void syncAllSharedKnowledge().catch(() => {})
      // "Send it at 3:00 pm" chat messages whose time has come (lib/chat/send-later.ts). Each is taken
      // out of the queue before its AI starts, so a tick can never send one twice.
      void runDueChatSends().catch(() => {})
      // The assistant's routines whose time has come (lib/routines/run.ts): each is stamped as taken before its
      // answer starts, one at a time under one runner lock, so an overlapping tick never fires one twice.
      void runDueRoutines().catch(() => {})
    }
    // 1.0: move app-created companies from ~/Alacran into ~/.alacran/companies,
    // once, BEFORE the first tick — a schedule firing mid-move would run in a
    // folder that is about to disappear. Production's real home only; a dev
    // server or an ALACRAN_DATA_DIR test run must never move real folders.
    // A failure here must never stop the server. Every git call in it is
    // bounded (15 s) and so is the whole step (60 s): a user's commit hook must
    // not hold the first launch of the update hostage.
    let stripGuides: (() => Promise<unknown>) | null = null
    if (process.env.NODE_ENV === "production" && !process.env.ALACRAN_DATA_DIR?.trim()) {
      try {
        const { runCompanyMoveOnce, runGuideStripOnce, defaultMoveDeps } = await import("./lib/migrate/move-companies")
        const { dataPath } = await import("./lib/data-dir")
        const deps = await defaultMoveDeps()
        const marker = dataPath("migration-1.0.json")
        await runCompanyMoveOnce(deps, marker)
        stripGuides = () => runGuideStripOnce(deps, marker)
      } catch {
        // Every company stays where it was, registered and working.
      }
      try {
        const { migrateLegacyChatsOnce } = await import("./lib/migrate/chats")
        const { dataPath } = await import("./lib/data-dir")
        // Each company's old single conversation becomes one of its assistant's
        // chats, and queued "send later" messages follow. Awaited BEFORE the first
        // tick so send-later never fires on a not-yet-migrated queue.
        await migrateLegacyChatsOnce({ dataDir: dataPath("."), markerPath: dataPath("migration-chats-1.0.json") })
      } catch {
        // Old chats stay where they are; the next launch retries.
      }
    }
    // unref so the timer alone never keeps the process alive.
    setInterval(tick, 60_000).unref()
    // Catch up immediately on launch, so opening the laptop at 09:00 still
    // gets you the 07:00 run rather than making you wait for the next tick.
    tick()
    // Removing the old operating guide commits in the user's repo, which runs
    // their hooks: never awaited, so it can't delay the server.
    if (stripGuides) void stripGuides().catch(() => {})
  }
}
