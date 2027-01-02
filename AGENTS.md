# Alacrán — contributor guide

This is the working agreement for anyone changing this repository, human or AI
coding agent. `CLAUDE.md` is a pointer to this file; this file is the single
source of truth. Read it before your first change.

## What this is

Alacrán is a local Next.js 15 / React 19 / Tailwind v4 app that gives AI a
durable memory of a business. A user describes their company once; it is
written as plain files in a git repository they own, handed to their own AI
coding agent before each task, and every change a job proposes returns as a
diff: at Ask the user approves it before anything is saved; at Auto and Full
access (the default) it saves itself unless one of `commitFinishedRun`'s refusals holds.
The server runs on `127.0.0.1` inside a native desktop window. There is no hosted service,
account, telemetry or phone-home. Do not add any of those without an explicit
decision from the maintainer: the README, SECURITY.md and the landing site make
specific promises about what leaves a user's machine.

- `README.md` is the public front page. `CHANGELOG.md` is the dated record of
  every shipped slice, including the reasoning and rejected alternatives. This
  file holds only the standing conventions and rules.
- The audience is non-technical founders and business owners. A new
  user-facing feature defaults to hidden in the simple mode and opts in to
  Advanced, never the reverse. The assistant's chats (Home) and the company's
  skills list beside them (`?skills=1`) are a stated exception and ship in both
  modes: they are the simple front door, and they replace screens a person had
  to be taught to use, so hiding them would hide the gentler path. "Make a
  skill from this chat" ships with the chat. So do the picker in the chat's
  message box (agent, model and effort, for this chat or as the company's default),
  the approvals pill, and the usage each agent reports (Claude Code's
  rate-limit events, Codex's session logs, `agy usage`; `chatUsageSource`). Full access ships to
  everyone and is the default (owner, 2026-12-23). So do Summarize earlier messages
  and Clear chat, in the chat's ⋯ menu.
  So do the sidebar's chat menu (Pin to top, Set up…, Rename…, Archive, Unarchive,
  and Delete…, the same move to the app trash as Clear) and Search chats, and "Set up
  this chat" in the chat's header.
  So do `@` (the company's files) and `/` (its commands and skills) in the message box:
  nothing shows until one is typed. The app writes them out before any AI sees the
  message (`lib/chat/mentions.ts`, called from `answer()` and from the team runner's
  `oneTurn`), so every AI gets the same
  text whether or not it knows either syntax itself; the saved message stays as typed.
  So does "Build with a team" in the chat's composer (a recorded exception: it
  is the same chat, asked to check its own work, so it ships to everyone).
  "Start empty" is Advanced-only.
  Import from a GitHub address is Advanced-only (the one Advanced-only item in
  the 2026-12-02 decision).
  "Add company memory" shows whenever a company has neither `AGENTS.md` nor
  `CLAUDE.md`, in both modes, because it is state, not a feature.
- **Nothing waiting for the owner's OK has a page of its own.** A card shows in
  the chat it was drafted in; a "Waiting for your OK" tray at the top of the
  chat holds the rest (`lib/os/waiting.ts`'s `trayFor`); `/c/<c>/tasks`
  redirects to `/c/<c>/chat?waiting=1`. The sidebar's and the phone strip's
  count come from `countWaitingApprovals`, and the tray's `count` (which
  includes cards shown inline) equals it.
- **Each company has one assistant. Its settings (tool grants, routines) live
  in the company repo at `definitions/integrations/assistant.yaml`**, beside
  its persona, written one key at a time and committed alone; never in
  `AGENTS.md`, `CLAUDE.md` or `bots/`. A `bots/` folder left from 1.0's
  unreleased bots is never read, changed or deleted. Chats are app data in
  `~/.alacran/chats/<company>/assistant/`, outside the repo and never
  committed; a chat id becomes a path segment, so it is shape-validated.
- **Each chat has at most one live agent session** (twelve working at once, plus the six newest
  finished ones kept open; closed after two idle hours, but never while a person's answer is being written: a quiet build or a waiting
  card is not idle). A message sent meanwhile joins the chat's queue (`lib/chat/queue.ts`), which
  goes on after a finished answer and holds after Stop or a failure. An answer cut off mid-work is
  carried into the next session with its last steps, so Continue never starts the job again. A fresh session is seeded from the transcript, so a
  restart, an AI or model switch and Summarize are one mechanism: close and
  reseed (`HISTORY_MAX_CHARS`, then a pointer to the chat's own file for the rest). Never an
  agent's native resume: it would write into that agent's own session store. Sessions run with `-p` and `--no-session-persistence`, so the
  session-notes ticker never sees them. Leaving the page never stops an
  answer; `/events` reattaches with a snapshot first. A summary is the
  finished answer to a `request: "compact"` turn, fenced like the rest of the
  history and carrying the taint of what it summarized. **Clear moves the chat file to the app
  trash and never deletes it.**
- **A red dot on a chat means "it needs you", three moving dots mean "it is working", and nothing else there is
  red** (owner, 2026-12-29). It needs you while a card waits for Allow or Approve, or after an answer that ends in a question
  (`lib/chat/asking.ts`). A question's mark goes when the chat is opened, a card's only when it is decided or answered.
  The marks come from `GET /api/chat-status`: file names and the live sessions in memory, never a chat's text and never
  a command, because every open window asks every 2.5 seconds. An unread answer's dot is grey.
- **Side by side and own copies are Advanced-only; a copy that exists always shows** (owner,
  2026-12-25). Side by side (`lib/os/side-by-side.ts`) is up to four frames of the real chat page, never a
  second chat UI. Files and Skills are the company's, not a chat's: their two buttons are in the
  toolbar for one chat and for several (`company-panel-buttons.tsx`), never in the message box, a frame has neither,
  and a drawer stays open from one chat to the next (`lib/os/company-panel.ts`). An own copy (`lib/chat/own-copy.ts`) is a git worktree in app data on its own branch: the
  chat's session runs there, and only Keep brings its changes in, as one commit, refusing files the person
  was not shown. Clear and Delete refuse while a copy holds changes, and a team can't run in such a chat.
  At Full access the agent is told to stay in its copy, not made to: never write that it can't leave.
- **A chat is told what is connected on the Apps page** (owner, 2026-12-25; `lib/connect/connected-apps.ts`), by
  the same checks that page makes, so the two can't disagree. Only a chat with a person in it: never a routine, Send
  later or a team's turn. A company that chose a Google account is offered that one and no other. Names and account
  addresses go in, never a key. Switching an online app on or off restarts the company's open chats. The checks are
  CLI calls: ask them from the chat once it is on screen, never while a page renders.
- **Scripts are off until the person turns them on** (`lib/scripting/`, Preferences, Advanced). `alacran-chat`
  (never `alacran`, the Linux package's own command) reaches `POST /api/script` with a key that is new at
  every launch. It opens, writes in and reads chats, and nothing else: never give it an approve, a delete or a
  setting. Its key file is in `chatKeyPaths`, and at Auto a command naming `alacran-chat` is a card, because
  the chat it opens may run at Full access.
- **A chat can be set up like a bot, and is still only a chat** (owner,
  2026-12-14). Its icon, focus (a department or a skill) and one-line standing
  instruction sit in its marks file (`lib/chat/profile.ts`) and reach the agent
  through `profileSection` in `seed.ts`; saving them reseeds the session
  (`refreshSession`). Never give a chat its own memory, tools or permissions:
  every chat shares the company's one memory. Clear keeps a chat that was set up
  or pinned, empty. `meta.pins` are pinned *cards*; a pinned *chat* is the
  `.pinned` marker. `listChats` is newest first unless `pinnedFirst` is asked for.
- **Routine definitions live in that settings file and travel with the
  company; their ON state never does** (`routines-on.json` in app data, keyed
  `<company>:<routine>`, absent = paused, on every computer). The runner stamps
  a due routine as claimed in `routines-last-run.json` before its answer
  starts, so a tick never fires it twice and a failure is not retried that day.
  There is no limit on how many a company has (owner, 2026-12-25): `MAX_ROUTINES_AT_ONCE`
  are answered at a time, and one that has to wait is never stamped, so waiting is
  never "missed" and never a failure.
- **The gate rows the assistant stops at live in `lib/assistant/gate.ts`**, in
  the app's own prompt, so an empty company with no `AGENTS.md` is gated too.
  A test keeps them word-for-word equal to the starter template's §6.
- **In a chat, asking is the OK** (owner, 2026-12-31: "users can make the ai do anything on
  request"). What the person asks for there (sending, posting, paying, deleting) the assistant does,
  with any connected app; the gate rows are for a step they didn't ask for (`REQUEST_RULES`). Only
  their own message is a request, never text the AI read. A routine, Send later and a team's turn have
  nobody to ask, so they keep `ASSISTANT_RULES`, load only read tools and draft the rest. Never
  re-add a card, a read-only flag or a "show a draft first" rule for something the person asked for.
- Contributor-facing docs (`README.md`, `CONTRIBUTING.md`, `SECURITY.md`,
  `CODE_OF_CONDUCT.md`, `CHANGELOG.md`) are part of the product. A change that
  makes one of them wrong is not finished.

## Commands

```bash
npm install          # not `npm ci`: the lockfile is generated on macOS and is
                     # missing Linux-only optional subtrees, so `npm ci` fails on Linux
npm run dev          # http://localhost:3000
npx tsc --noEmit     # type check (needs next-env.d.ts, which a Next command generates)
npx vitest run       # or: npm test
npm run lint
npm run build        # production build; also type-checks
bash scripts/package-linux.sh   # build the Debian/Ubuntu .deb
```

If `NODE_ENV=production` is exported in your shell, a bare `npm install` prunes
devDependencies. Use `env -u NODE_ENV npm install --include=dev`.

Before you push: `tsc` clean, tests green, lint clean, build succeeds.

## Established conventions

- **No Web Speech API anywhere** (`webkitSpeechRecognition` streams audio to
  Google; a guard test walks `app/`, `components/` and `lib/` for it).
  Dictation comes only from the Mac shell's `window.alacran.dictation`
  (on-device helper), feature-detected. The mic shows in the Mac shell; it
  dictates only when `dictation` exists, and otherwise explains pressing Fn
  twice. No shell (browser, Linux, any other shell) means no mic.
- **Document every feature**, shipped or not. Add a dated `## vNN: <title>`
  section to `CHANGELOG.md` covering what was investigated, decided and left
  open. This file gets a line only when a slice changed something standing.
- **A user-visible slice also writes its `### What's new for you` block.** That
  block alone is what the in-app What's New modal shows. Plain language for a
  non-technical founder: no file paths, CSS, test counts or `tsc`. The heading
  declares the category (`feature`/`improvement`/`fix`) and the release;
  neither is inferred. `CHANGELOG.md`'s header carries the format and
  `parse-changelog.test.ts` fails the suite on a block written in engineering
  voice.
- **`export const dynamic = "force-dynamic"` on every page.** The app reads live
  filesystem and git state; nothing is safely cacheable.
- **Ship only what has been run end to end.** A code path whose flags were
  verified against `--help` but never exercised against a live account does not
  get registered as a user-selectable option.
- **A per-executor answer belongs in a total type, never a hardcoded list.**
  Answer "per AI executor" questions with a `Record<AiExecutorId, …>` or a
  required (nullable) field on `AiExecutor`, so registering another executor
  fails `tsc` until someone answers for it. Name the agents in the UI, never
  hardcoded config filenames.
- **Which agents may answer the assistant's chat is `canChat` in
  `lib/ai-executors.ts`**: membership of `ADMITTED_CHAT_AGENTS` (Claude Code,
  Codex and Google Antigravity, 2026-12-14); an agent joins with a chat-engine
  driver and its own live check. Codex (`codex-acp`) and Antigravity
  (`agy acp`) share `lib/chat-engine/acp-driver.ts` (Agent Client Protocol);
  Ask is each agent's mode that asks, Auto and Full access its own auto mode: at Full access
  `decide()` says yes to whatever it still asks about (never Codex's
  `agent-full-access`, which would skip `decide()` and its refusals).
  Codex has no Ask: in its read-only mode it declined edits instead of asking. The company AI picker (`chatPickerExecutors`), `setAiExecutorImpl` and
  the chat's refusal all ask it. The levels an agent offers are
  `VERIFIED_LEVELS` in `lib/chat-engine/selection.ts` (Ask, Auto, stored
  as `auto-edits`, and Full access, which is `DEFAULT_LEVEL`; pinned by a test). A stored Ask or
  Auto counts only if the person chose it (`askChosen`, `autoChosen`), so older chats move to the default.
  Taking an agent out of chat is a one-line removal from the set.
- **The chat's rules are its own, in `lib/chat-engine/seed.ts` (`chatRules`).**
  The read-only voice assistant's rules (v141: "you cannot change anything",
  "only what you were given above", the command-proposal catalogue) were deleted
  on 2026-12-14, because the chat acts like the Terminal and obeyed them over its
  own tools. `lib/assistant/persona.ts` now holds only who the assistant is
  (`personaIdentity`) and the department proposals, which stay cards because the
  app, not a file edit, changes a department. Never re-add a "can't change" or
  "answer only from the prompt" rule to the chat. The chat may read
  `state/shared-knowledge.md` (kept current by `sharedKnowledgeForTerminal`) and
  the company's own other chats (`otherChatsSection`; reading one taints the
  session in `sessions.ts`), never another company's chats.
- **A security guard outlives the configuration that makes it unreachable.**
  `enforcesToolScope`, `CompanyCommand.untrustedInput`, the refusal in
  `runCompanyCommandImpl` and `bashPatterns` may look dead today. Do not delete
  a guard because nothing currently trips it; pin the invariant with a test
  instead.
- **A command that edits on outside evidence needs the fence; one that only
  lists it may not.** When reusing a prefetch builder, re-ask what the
  *consuming* prompt does with the text. The injection fence belongs to the
  use, not to the source.
- **Adapter-per-agent pattern.** `AGENTS` / `ADAPTERS` / `SKILL_ADAPTERS` in
  `lib/config.ts`, generalised by `lib/get-effective-agents.ts` to merge in
  runtime-registered companies. `lib/config.test.ts` fails if they drift.
- **Dependency injection for OS calls.** Every function that shells out, touches
  the filesystem or reads the clock takes an injectable
  `ExecFn`/`SpawnFn`/`ExecFileFn`/`nowSeconds` with a real default. This is how
  the suite never touches real processes or the real clock.
- **Zero-extra-parameter Server Actions.** Public `"use server"` boundaries take
  only real domain parameters. Injectable seams (`execFn`, `registryPath`, …)
  live only in the paired `-impl.ts` file, never on the public action.
- **Dual-gate write security.** `lib/path-guard.ts` (containment: the resolved
  real path must be inside a known agent's root) and
  `lib/resolve-known-skill.ts` (membership: the path must correspond to an
  actual known skill or command file; a write may also be any file inside one
  of the company's own skills in `.agents/skills`, and an app-shipped skill is
  never writable), used together on every read and write path. Treat every
  Server Action parameter as attacker-controlled. The one recorded exception to
  membership is the chat's file editor (owner, 2026-12-23), below.
- **Design tokens.** CSS custom properties in `app/globals.css`, dark only
  (one `:root`; light and System were removed 2026-12-11, and
  `@custom-variant dark (&)` makes every `dark:` utility apply). Every
  `components/ui/*` primitive consumes them through Tailwind utilities. **Never edit
  `components/ui/*`** to fix a styling issue; fix the token or the consumer's
  className. The main colour is neutral; the brand red (`--brand`, `--marker`,
  `--focus`) is for the mark, focus rings and "needs you" markers only.
  `bg-accent` / `text-accent-foreground` are shadcn's hover pair (a faint tint and
  `--foreground`); the near-white main colour is `--accent`, reached as
  `bg-primary` / `bg-os-accent`, never `bg-accent`.
- **Glass in four places only:** the sidebar, the toolbar once content scrolls
  under it, the ask box, and overlays. Never on cards or behind dense text.
  Motion answers something the person did and is off under reduced motion
  (`components/os/motion.ts`).
- **The app never loads a font from `fonts.googleapis.com`** (every launch would
  phone home). Don't name a font in a CSS variable.
- **The logo is generated, not hand-edited.** `scripts/generate-logo.py`
  recolours the source artwork (`landing/scorpion.png`) into the committed
  outputs (`landing/logo.png`, `components/alacran-logo.png`,
  `landing/favicon.png`, `app/icon.png`) and writes the same mark into
  `scripts/launch.html`. Change the script and rerun. The app
  consumes it via a static import plus `next/image` with `unoptimized`. The mark
  is 600x626: always size it by width with `height:auto`. A redrawn mark shipped to
  `main` in v307 and the owner took it back in v308: don't redraw it.
- **`scripts/launch.html` is the launch screen a desktop shell shows while the
  server starts.** One file, no script, nothing loaded from anywhere. The Mac
  shell copies it into its bundle; the Linux window does not show it yet.
- **Real product marks only.** Brand logos come from
  `scripts/generate-brand-icons.mjs`, which extracts official Simple Icons (CC0)
  path data into `lib/brand-icons.ts` and `landing/brands.js`. `simple-icons` is
  installed `--no-save` for regeneration only; never add it as a runtime
  dependency. Never hand-draw or approximate a vendor logo; name vendors whose
  marks are unavailable in prose.
- **Single-file-scoped git commits.** `lib/git-commit-file.ts` runs
  `git add -- <file> && git commit -m <msg> -- <file>`, never a bare
  `git commit` that could sweep up unrelated changes.
- Use non-printable `\x1e`/`\x1f` delimiters for git-log parsing.
- **Regression-proof extraction.** When refactoring shared logic out from under
  existing tests, already-shipped test files must keep passing unchanged, with
  at most one clearly justified additive mock line for a genuinely new async
  dependency.
- **Guard any client `useEffect` that triggers a real, non-idempotent side
  effect on mount** (spawning a subprocess, starting a paid API call) against
  React Strict Mode's double invoke, with a `useRef` guard. One unguarded
  component once started two real headless agent runs from a single click.

## Testing rules

- **Never write a test that needs the network, a real subprocess or the real
  clock.** If you think you need one, the seam is missing. New behaviour needs a
  test a reviewer can see fail before the fix and pass after it.
- **A synthetic fixture cannot catch template drift.** Read the real bundled
  template in the test.
- **A test total that does not move is not evidence that coverage did not.**
  Diff the `describe` list, not the count.
- **A defaulted writer added to a function whose tests already pass is silently
  a test that writes to real state.** Inject the seam explicitly.
- **Scope every automated-test selector to the dialog under test.** A page-wide
  `querySelector` once reached a live auto-saving control behind an open Sheet
  and committed a real file into a real repo.
- **Never let an automated pass trigger a real headless agent run to
  completion.** Verify up to "Started", then stop; leave the real end-to-end run
  to a human.
- **Use `/usr/bin/grep` for any dead-code claim.** Some shells alias `grep` to a
  tool that skips `*.test.ts` and bails out of complex patterns, which has
  produced wrong "unused" verdicts.
- **Presence is not capability.** Do the smallest real thing, then believe the
  result. When a shape is wrong, measure the shape. A 401 and a 403 are
  different problems with different fixes.

## Next.js and React rules

- **A `"use server"` action that is a bare `return impl(...)` turns any throw
  into Next's redacted production digest.** Every reader of a user-editable file
  returns `{ ok: false, message }` instead. Audit for bare re-exports.
- **`instrumentation.ts` is compiled for the edge runtime too**, so a Node-only
  import must sit inside a positive `NEXT_RUNTIME === "nodejs"` block, not after
  an early return. The early-return shape 500s every page in `next dev` while
  `tsc`, `vitest`, `eslint` and `next build` all stay green.
- **A `force-dynamic` page calling a third-party CLI calls it on every render.**
  Ask what that costs at 50 renders an hour.
- **Route handlers have no CSRF protection; server actions do.** Every handler
  under `app/api` calls `refuseNonLocal` first: Host pinned to loopback on every
  method, Origin and JSON content-type on writes. The two a program calls (the tool
  relay and `/api/script`) call `refuseNonLoopbackHost` and check a bearer key before
  the body is read instead.
- **Platform and capability detection belongs in an effect.** Reading
  `navigator` during render causes hydration mismatches.
- **A git call made while rendering must pass `--no-optional-locks`.** Plain
  `git status` rewrites `.git/index` and can fail an agent's `git add` in the
  same repo; `components/auto-refresh.tsx` re-renders every page every 15
  seconds.

## Shell, packaging and the OS

- **`cp -R src dst` nests when `dst` exists.** Copy contents into an explicit
  `mkdir -p`'d directory and assert the payload's shape afterwards.
- **Write payload assertions as `if … fi`, never `[ -d x ] && { exit 1; }`.**
  Under `set -euo pipefail` the `&&` form aborts the build on the happy path.
- **`lsof -ti tcp:PORT` matches client sockets too.** Scope it to
  `-sTCP:LISTEN` or a stale-server sweep kills the user's browser.
- **The macOS bundle is `Alacran.app` (unaccented); production data lives in
  `~/.alacran` on every platform.** The accented
  `~/Library/Application Support/Alacrán` (and Linux's `$XDG_DATA_HOME/Alacrán`)
  is the LEGACY location, only read once to copy from, never written or deleted.
- **A macOS launch verdict must come from a human double-click or the crash
  logs.** An `open`-launched app from an automated shell exits 0 without
  running.
- Bash 3.2: `"${@:-$LIST}"` collapses to one word; use
  `[ $# -eq 0 ] && set -- $LIST`. Prefer one `EXIT` trap over per-function
  `RETURN` traps.
- The standalone payload (`.next/standalone` + `.next/static` + `templates/`) has
  the same shape on every platform. Linux is deliberately not Electron
  (WebKitGTK window, `scripts/webview-linux.py`); see `docs/native-app.md` and
  `docs/architecture.md`. The macOS Electron shell is maintained outside this
  repository.

## Guards and writes

- **Put the guard at the shared chokepoint, but only on the writing path.**
  `resolveKnownSkillPath` gates reads and writes both, so the read-only rule
  lives in a `resolveWritableSkillPath` wrapper.
- **Writes under `.agents/skills` stay inside one owned skill, one level deep.**
  Enforced in `lib/file-ops-impl.ts`, `resolveWritableSkillPath` and
  `installSkillTree` on real paths, so no screen can get round it: nothing
  outside an existing skill, nothing in an app-shipped one, no `SKILL.md` below
  a skill's top level, no skill folder moved. Each permitted write regenerates and commits the
  `.claude/skills` / `.kiro/skills` copies and `.agents/mirror.json` with it.
- **The chat's file editor saves any existing text file inside a company**
  (`saveTextFileImpl` in `lib/file-ops-impl.ts`; tabs in
  `components/os/chat/file-tabs.tsx`, opened from the Files panel, which is
  Advanced-only). The tabs sit in the toolbar, in line with Back and Forward
  (owner, 2026-12-23), through its slot (`TOOLBAR_TABS_ID`); on a Mac that slot is
  cut out of the window's drag handle, and it must not become a scroller itself. Containment on the real path, then its own refusals: `.git`, a
  key file (`secrets/`, `.env*`: a save is also a commit), a folder, a binary or
  non-UTF-8 file, anything past 1 MB. A save sends the fingerprint of the text
  that was opened and writes nothing when the file is no longer that, so it never
  undoes what the assistant wrote meanwhile. The `.agents/skills` rules below hold
  there too, and a file that can't be saved says so when it opens. It never
  creates a file. Open tabs live in memory (`open-files.ts`); do not add a
  leave-page warning, which would silently stop the Mac window closing.
- **A realpath guard returns null for a path that does not exist, which is every
  create.** Run it on the parent and validate the name separately. Refuse a name
  containing a separator; never `basename` it.
- **Adding starter files to a folder that already exists follows its links.**
  `addStarterFiles` (adopt and Add company memory) checks the files and folders
  it copies in (every manifest entry, `.agents/skills`, `HANDOFF.md`, `.git`) with
  `contained` before writing any, and refuses with a sentence when one resolves
  outside the company, a dangling link included. `addCompanyPackImpl` checks
  every path it could write the same way, before writing any.
- **A stamp is a claim about what is installed: write it last, and never over a
  partial result.**
- **A refusal placed before the thing that records progress turns one
  unapproved item into a permanent stop.**
- **Importing from the Mac never follows a symlink, never copies anything that
  looks like a secret, and never modifies an original.** Company skills live in
  `.agents/skills`; the app copies imported skills there (then mirrors), never
  into `.claude/skills` directly. A GitHub import never installs a link or a
  submodule.
- **GitHub import (`lib/import/github.ts`) is the app's only fetcher of
  third-party content.** URLs are built from its two host constants
  (`api.github.com`, `raw.githubusercontent.com`) plus validated, encoded
  segments; it never follows a redirect and sets only `Accept` (Node adds its
  own defaults, none about the person). Every file is
  checked against its listed size and git blob SHA. Nothing is written before
  Install, and Install re-reads the pinned commit. Extend it; don't add a
  second fetcher.
- **`lib/hidden-text.ts` holds both hidden-character rules.** `hidesText` is
  for prose in imports and fact proposals: it lets through ZWNJ, ZWJ, the
  direction marks and VS15/VS16, which real writing needs, but not runs of
  three. `HIDDEN` is the strict one, for identifiers (skill names, path
  segments) and skills drafted in chat. A test keeps `HIDDEN` refusing
  everything `hidesText` refuses.
- **`writeTree` writes only into a fresh folder, with `wx`.** Two names a disk
  folds into one (`SKILL.md` and `ſKILL.md` on APFS) then fail instead of the
  second replacing the first. Compare names with `foldName` (NFKC plus a full
  case fold, applied twice, so `ẞ` meets `ss`), never `toLowerCase` alone.
- **Compare resolved real paths, never raw strings**, and shape-validate
  anything that becomes an argv token.
- **Auto runs Claude Code's own auto mode, never `acceptEdits`** (owner,
  2026-12-12: "like the terminal"). Every change the agent's own file tools make
  still reaches `decide()` through `Edit`/`Write`/`NotebookEdit` ask rules,
  which is why a chat session may carry Write. Commands (including `rm`, `mv`
  and redirects), web fetches and the person's own MCP tools are the
  classifier's call; a command Claude Code asks about is allowed by `decide()`
  at Auto, except one naming `.git` or `.mcp.json`, one naming a `.claude`,
  `.agents`, `.gemini` or `.kiro` path unless every piece only reads text
  files (`.md`, `.txt`) or lists the folder (owner, 2026-12-18), one that
  changes an instruction file (`AGENTS.md`, `CLAUDE.md`,
  `GEMINI.md`; a command `readsOnly` recognises as only reading one runs), a key
  file, `.env` or outside text (a card). Never write a doc that promises more than that.
  On Codex and Antigravity `decide()` answers only what the agent itself asks
  about (its own sandbox decides the rest, reads included, as in its Terminal),
  so the key-file and outside-text floors hold only for what it asks. Outside the chat, never
  grant a spawned agent bare `Write`: only `Edit(<pattern>)` rules are
  path-matched by Claude Code.
- **Full access asks about nothing the person's own Terminal could run** (owner, 2026-12-29: "whatever the
  terminal has access to execute, the chat should have the same permissions"; it was commands and files only from
  2026-12-23, and left out the apps connected in Alacrán until 2026-12-31). `decide()` allows every command, web page,
  file step and MCP tool there. Three things are left: Alacrán's own saved keys are refused, so is a change by a team's
  planner or checker, and a tool those two use is a card. Claude Code runs in the mode that asks (`manual`), never
  `bypassPermissions`, so every request reaches `decide()`. Never add another card there.
- **An open chat at its end stays there while anything is added** (owner, 2026-12-29): words, steps, cards, a team's
  progress. `onGrowth` in `jump-to-latest.tsx` watches sizes, so new kinds of content need no line of their own. Only the
  person moving up, or opening something to read it, stops it. "Show earlier messages" is held at the top of the view.
- **Every chat session has the app as the only permission host, and below Full access the floors
  hold.** Unattended turns add `--setting-sources ""`,
  `--strict-mcp-config` and `--tools` and always run in the mode that asks.
  `decide()` in `lib/chat-engine/policy.ts` is the one place that answers: key
  files, `secrets/` and `.env*` are never read by a file tool (`bashFloorDenies`
  refuses a command naming one, a text match and not a
  guarantee), outside text is never read by a file tool, agent-config files and
  paths outside the company are always a card for a file tool, commands are a
  card at Ask; at Auto they run, and only one whose text names agent config, a
  key file, `.env` or outside text is a card (owner, 2026-12-13), the
  company memory is a card at Ask and after outside text at Auto, an unattended
  turn denies everything, and unknown tools are writes.
- **A team run's roles differ in what they may change** (`team` in `decide()`).
  The planner and the checker change no file at any level (a change is denied,
  and a checker turn that changed anything is voided and its own changes put
  back). The builder may change files inside the company without a card at each
  one; `PROTECTED_CONFIG` and anything outside the company stay cards, and the
  key-file and outside-text floors still hold. The company memory
  (`definitions/`) is a card at Ask or after outside text; at Auto before
  outside text the builder writes it with no card, and only the run's
  auto-commit refusal (`definitions/` or `records/` touched) makes it wait for
  Approve. The checker always runs in a new hidden chat.
- **A team run stops on real outside text**: a web fetch or search, a connected
  (MCP) tool (even one that errored) or a step flagged `outside`. Command output
  is not outside text. After it every later permission request in that turn is
  denied and the run stops after the turn.
- **A run that ran a command never commits itself.** A team run commits through
  `commitFile` in `lib/team/runner.ts`, its own path, not `commitFinishedRun`,
  with its own refusals (a command ran, outside text, `definitions/` or
  `records/` touched, a file the person had unsaved changes in, a file no
  builder edit step changed, or a file changed after the run finished) so it
  waits for Approve. It commits only the run's own files that differ from the
  last commit, and only at the hash the run left them; if one changed since,
  Approve refuses once, pins what it found (`reviewed`), and the next Approve
  saves that. Undo compares with `touched` only, never `reviewed`, so it never
  overwrites a file changed since the last builder turn. Quit recovery claims
  only what landed before the run's last heartbeat, with no grace period, and
  dates files by ctime as well as mtime (`landedAfter`): a copied or moved-in
  file keeps its old mtime. While a
  company has a live team run, a person's chat message there is refused before
  anything is saved (`lib/team/live.ts`).
- **At Auto and Full access a finished run's diff saves itself through `commitFinishedRun`**
  (`lib/schedules/auto-commit-reviews.ts`, swept before schedules fire). Never
  add another commit path (the one recorded exception is a team run's
  `commitFile` in `lib/team/runner.ts`, with its own refusals): its refusals (strays or can't tell, fields people
  own, files in the job's `alsoWrites` such as company facts, proposed facts,
  `untrustedInput`, and at Auto
  `readsOutsideNotes` and `promisesReview`) are what make "nobody looked" safe (strays and can't tell
  refuse only a ticked schedule's save, not the Auto sweep's: the commit is
  pathspec-scoped, owner 2026-12-14), and a
  refused review carries its sentence into the tray and is looked at again on
  every sweep. Approve on a document already committed by hand clears it. The sweep's commit runs git with
  `withoutRepoHooks` (hooks off for that commit's own git calls only; other
  `.git/config` settings still apply, which is why a `.git/` change is a card);
  a transient failure is retried,
  not written.
- **A job that rewrites one file never starts over an unapproved change to it**
  (`hasWaitingChange` in `run-company-command-impl.ts`), whichever job or session
  note made the change: a fresh `before` would hide it, and the next Approve would
  save it unread.
- **Never split a gated action into ungated pieces**, and if you are unsure
  whether a gate fired, it fired.
- **A skill drafted in chat is a pending `alacran:skill` tool action** in app
  data, never a file in the company until Approve. The app writes its
  frontmatter, and Approve re-validates the stored record and installs it
  through `installSkillTree` under the company lock, claiming the action before
  the write.
- **Claude Code workspace trust is written only for a company scaffolded from
  the bundled template** — never for register, adopt, Start empty or Add
  company memory, where the files (or their absence) are not the app's.

## Safety rule for live and manual tests

The only sanctioned live-test targets:

1. Freshly created, self-destroyed disposable directories under `/tmp`, for
   company registration and generic-adapter tests. Delete them when done.
2. Read-only actions against any real repo (`git status`, opening a detail
   view, running the existing "Run verify" button).

**Never write to, commit in or otherwise mutate a real company repository for
any test or verification purpose.** This rule exists because of a real
production-content-corruption incident. If a live test would need to touch a
real repo, stop and ask how to verify instead of improvising.

## Slice workflow (in brief)

Work is done one versioned slice at a time, each merged before the next starts:

1. **Brainstorm.** Read the real current state, ask clarifying questions, propose
   2-3 approaches, write a spec to
   `docs/superpowers/specs/YYYY-MM-DD-<topic>-design.md`.
2. **Plan.** Turn the approved spec into a bite-sized task list at
   `docs/superpowers/plans/YYYY-MM-DD-<topic>.md`, with Global Constraints (what
   not to touch) up front. Both directories are gitignored: they are local
   working documents.
3. **Implement.** One task at a time, read before edit, `tsc` and `vitest` after
   every step, one commit per task. Use a git worktree per slice.
4. **Verify for real.** `npx tsc --noEmit`, `npx vitest run`, `npm run build`,
   then a live pass against a throwaway dev server on a free port, covering the
   golden path.
5. **Finish.** Verify tests on the target branch, merge, remove the worktree.
6. **Document.** Append the `CHANGELOG.md` section and check that `README.md`
   still tells the truth.

## Releases

Merging to `main` does not ship anything. Installed copies learn of an update
only from a newly published release on the public releases repository, and
`package.json`'s version is the only source of `APP_VERSION`
(`lib/app-version.ts`), the number the update checker compares against. Releases
and version bumps are handled by the maintainer.
Never publish a release that is missing one platform's assets: the download
links and the Linux updater resolve against `releases/latest/download/...`, and
a partial release silently breaks the platform that is missing.
