# Architecture

How the code is put together today, for someone about to change it.

Checked against 1.14.0 (commit 29871de) on 2026-12-23. If this page and the code
disagree, the code is right.

This page says where things are and how they connect. The standing rules are in
[`AGENTS.md`](../AGENTS.md), and the reasons behind each change are in
[`CHANGELOG.md`](../CHANGELOG.md). Security promises are in
[`SECURITY.md`](../SECURITY.md).

Paths starting with `~/.alacran/` are the app's own data on the user's computer.
Paths described as "in the company's folder" are in a user's own repository, not
this one. The Mac app's window is built by a separate Mac shell, outside this repo.

## What it is

Three things on one computer:

1. **A native window.** WebKitGTK on Linux (`scripts/webview-linux.py`), Electron on
   a Mac (the Mac shell).
2. **A local Next.js server** on `127.0.0.1`. This repo.
3. **The user's own AI command-line tool,** started by the server inside a company's
   folder.

A company is an ordinary git folder of Markdown and YAML. There is no hosted
service, no account and no telemetry.

The build is `output: "standalone"` (`next.config.ts`). `middleware.ts` refuses any
request whose Host isn't this computer, so a web page can't reach the server by
pointing its own domain at `127.0.0.1`.

## Layers

```
app/**/page.tsx          server components, all force-dynamic
components/**            client components where something is interactive
lib/<name>.ts            "use server" actions: real parameters only
lib/<name>-impl.ts       the logic, plus injectable exec / spawn / fs / clock
git, the AI tool, files
```

- **The `-impl` seam is what makes the tests safe.** The public action takes only
  what a caller may send. The matching `-impl` function also takes the exec, spawn,
  file or clock function to use, with a real default. `lib/default-exec-file.ts` is
  the shared real `execFile`.
- **`lib/exec-memo.ts` caches read-only checks** ("is `gh` signed in?"), because every
  page reads live state on every render. Failures are never cached, and Re-check
  clears it.
- **API routes** under `app/api/` exist for streams, uploads and pictures. Route
  handlers have no CSRF protection, so each one calls `refuseNonLocal`
  (`lib/http/local-request.ts`) first: a local Host always, plus a matching Origin
  and a JSON body on writes. The tool relay is called by the AI tool rather than a
  page, so it uses `refuseNonLoopbackHost` and its own pass instead.

## Companies and agents

In this code an `Agent` is a company: `{ id, name, rootPath, kind }`
(`lib/adapters/types.ts`).

`lib/get-effective-agents.ts` is the only right way to list them. It merges:

- **Registered companies,** from `~/.alacran/companies.json`
  (`lib/companies-registry.ts`). A normal company must be a git repository.
- **One built-in** (`lib/builtin-agents.ts`), a developer's starter repo that loads
  only when its folder exists. `ALACRAN_DISABLE_BUILTINS=1` turns it off.
  `lib/config.ts` holds its adapters.

A registered company's `kind` is `command-set`, or `external` for a folder the user
only wants to open in a terminal. `lib/agent-card-flags.ts` decides what each kind
may show: every flag is keyed to `command-set`, so a new feature is off for external
folders until someone opts it in.

Ways a company comes to exist:

- **From the template:** `lib/create-company-from-template-impl.ts` copies only what
  `lib/company-template-manifest.ts` lists from `templates/company-starter/`, adds
  the chosen pack, runs `git init`, commits and registers. It also marks the folder
  as trusted in Claude Code. Nothing else does that, because only here are all the
  files the app's own.
- **From an existing folder:** `lib/adopt-folder-impl.ts` adds what is missing and
  never overwrites. It refuses if a file it would write sits behind a link that
  leads out of the folder.
- **Empty,** or **restored** from a GitHub backup (`lib/github/`).

## AI executors

`lib/ai-executors.ts` describes the five AI tools: Claude Code, Codex, Google
Antigravity, Kiro and Kimi Code. The differences that matter:

| Question | Where it is answered |
|---|---|
| May it answer the chat? | `ADMITTED_CHAT_AGENTS`, asked through `canChat`: Claude Code, Codex, Antigravity |
| Which levels does it offer? | `VERIFIED_LEVELS` in `lib/chat-engine/selection.ts`: Full access, Auto and Ask; Codex has no Ask |
| Does it limit what a job may touch? | `enforcesToolScope`: Claude Code and Kiro |
| Can it be given named app tools in chat? | `supportsMcpToolAllowlist`: Claude Code |

- **Which AI a company uses** is written to `~/.alacran/ai-executors.json` by
  `setAiExecutorImpl` (`lib/ai-executor-registry.ts`, called from
  `lib/set-ai-executor.ts`). It accepts only an AI that can chat. A company already
  set to Kiro or Kimi Code keeps it. An unknown id falls back to Claude Code.
- **How the limit is passed on** differs. Claude Code gets it as arguments. Kiro reads
  a file, `.kiro/agents/alacran.json` in the company's folder, which
  `lib/executor-scope.ts` writes after the run lock is taken and before the process
  starts. If that write fails, the run stops.
- `lib/ai-executors.ts` is imported by client components, so it must never import
  `node:fs`. That mistake passes `tsc` and the tests, and fails only the build.

## Chat

Each company has one assistant and many chats. The engine is `lib/chat-engine/`; the
stored chat and its extras are `lib/chat/`.

**One message, start to finish**

1. `startChat` in `lib/chat-engine/sessions.ts` checks the request and saves the
   message.
2. One question, "What's waiting for my OK?", is answered by the app, with no AI. Everything
   else you type goes to the AI.
3. `lib/chat/mentions.ts` writes out any `@file` or `/command`, so every AI gets the
   same text.
4. The chat's live session gets the message. If there is none, a new one starts,
   seeded by `lib/chat-engine/seed.ts` with the rules, the company's facts and skills,
   and the earlier conversation.
5. Events stream to the page through `lib/chat-engine/routes-impl.ts`. Leaving the
   page doesn't stop the answer; coming back gets a snapshot, then the live events.

**Sessions.** At most one per chat. Twelve can be answering at once, and the six newest
finished ones stay open; each closes after two idle hours. An
answer being written for a person is never idle, however quiet it is. Restarting,
switching AI and summarizing are all the same move: close the session and seed a new one.
A new one is given about 120,000 characters of the conversation, newest kept, and the
path of the chat's own file for anything older.
An answer that was cut off is seeded with what it had written and its last steps, so
**Continue** goes on instead of starting again.

**Side by side.** `app/c/[companyId]/side-by-side` shows up to four chats, each the real
chat page in a frame, so one can't disturb another (`lib/os/side-by-side.ts`). Closing a
pane only stops looking.

**Files and Skills** belong to the company, not to one chat. Their buttons are in the toolbar
(`components/os/company-panel-buttons.tsx`), and what is open is in the address (`?files=1`,
`?skills=1`, `lib/os/company-panel.ts`), which the sidebar's chat links carry on. Side by side
opens them once, beside all the panes; a file mentioned there goes to the chat used last.

**A chat's own copy of the files.** `lib/chat/own-copy.ts` makes a git worktree in the
app's data, on its own branch, from the company's last commit. The chat's session starts
there instead of in the company. **Keep** merges it back as one commit and removes the
copy; it refuses when a file changed that the person hasn't been shown, when the company
has unsaved edits to the same files, and when the two don't fit together. Throwing the
copy away leaves the company as it was.

**Scripts.** With "Scripts can open chats" on, `lib/scripting/access.ts` puts
`alacran-chat` (`templates/tools/chat-cli.mjs`) in `~/.local/bin` and writes the app's
address and a new key to `script-key.json` at each launch. The command calls
`POST /api/script`, which can list companies and chats, open a chat, write in one and read
it (`lib/scripting/script-impl.ts`). Those chats go through the same `startChat` and queue
as the page's.

**The queue.** `lib/chat/queue.ts` keeps messages sent during an answer in a small file
beside the chat. The next one goes when an answer finishes. After Stop or a failure they
wait.

**Drivers.** `lib/chat-engine/claude-driver.ts` runs `claude -p` with streamed JSON.
`lib/chat-engine/acp-driver.ts` speaks the Agent Client Protocol to `codex-acp` and
`agy acp`.

**Permissions.** `decide()` in `lib/chat-engine/policy.ts` is the one place that
answers a permission request: allow, deny, or show a card.

| Level | What `decide()` answers |
|---|---|
| Full access (the default) | Yes to commands, web pages, files anywhere and every MCP tool: the user's own, and those of the online apps connected in Alacrán. A card only for a tool a team's planner or checker uses. Google, Outlook, GitHub and Beeper are command-line tools, so they count as commands. `composio.json`, `voice.json`, `script-key.json` and the per-run temp folder are refused, and a team's planner and checker still change no file |
| Auto (stored as `auto-edits`) | On Claude Code its own classifier decides commands, web pages and the user's own MCP tools first, often with no card. Of what still gets here: yes to changes inside the company and to most commands; a card for AI config files, paths outside the company, company facts once outside text has arrived, a command naming `alacran-chat`, and any web page or MCP tool Claude Code asks about. Key files are refused |
| Ask | A card for every change and command. Key files are refused |

- A turn with nobody there is denied everything it asks, at any level.
- What the user's own Claude Code settings already allow is never asked about, so it never
  gets here. On Codex and Antigravity `decide()` sees only what the AI chooses to ask
  about; their own sandbox decides the rest.
- At Full access Claude Code runs in the mode that asks (`manual`), never
  `bypassPermissions`, so every step still comes to `decide()`, which can refuse it.
- A chat uses its own level, else the company's default. With neither, a Claude Code chat
  starts at Ask if the user's own settings say to ask first
  (`lib/chat-engine/claude-default-mode.ts`), and otherwise at Full access.

**The five stops.** `lib/assistant/gate.ts` puts the list (money, contracts,
irreversible operations, publication, credentials) into the prompt, and
`lib/chat-engine/gate.ts` turns the AI's answer into a card. In a chat with a person in
it the rules are `REQUEST_RULES`: what they ask for is approved by asking, so the AI does
it, and the stops are for a step they didn't ask for. A routine, Send later and a team's
turn get `ASSISTANT_RULES`, which stop every time. Both are instructions to the AI, not
enforcement.

**Files**

| File | What it does |
|---|---|
| `lib/chat/conversation.ts` | The transcript, one append-only file per chat |
| `lib/chat/meta.ts` | Reactions, pins and titles, beside the transcript |
| `lib/chat/profile.ts` | A chat's icon, focus and one-line instruction |
| `lib/chat/picture.ts`, `lib/chat/media.ts` | Pictures from the company's folder; web media, loaded only on a click |
| `lib/chat/agent-usage.ts`, `lib/chat/ai-limits.ts` | How much of each AI's usage limit is left |
| `lib/chat/queue.ts` | Messages sent while an answer is being written |
| `lib/chat/send-later.ts` | Messages set to go at a time |
| `lib/chat/skill-draft.ts` | "Make a skill from this chat" |

Files the chat edits directly are changed but not committed, at every level. The app
commits only what goes through one of its own paths below.

**The file editor.** In Advanced mode, a file clicked in the Files panel opens as a tab in
the toolbar (`components/os/chat/file-tabs.tsx`; the open tabs live in memory in
`components/os/chat/open-files.ts`). `saveTextFileImpl` in `lib/file-ops-impl.ts` saves and
commits that one file. A save carries a fingerprint of the text that was opened and writes
nothing if the file has changed since. It opens existing text files only, never git's own
files or a key file. It skips the skill-membership check and nothing else: the path check
still holds, and so do the `.agents/skills` rules (only inside one of the company's own skills,
never one the app ships). Keep both.

## Memory

The company's memory is files in the company's folder: the company file
(`definitions/ontology/company.yaml`), `docs/decisions/`, `docs/retros/` and `notes/`.

- **Save cards.** The chat proposes a fact; `lib/memory-core/proposals.ts` stores it in
  `~/.alacran/memory-proposals/`. Keep edits only the line the fact belongs to and
  commits only the company file. `lib/memory-core/company-file.ts` reads that file and
  `lib/memory-core/actions.ts` is the public side.
- **Refresh** is a job that compares the company file with newer evidence.
- **Preferences.** `lib/os/preferences/block.ts` adds the rules in
  `definitions/preferences.md` (in the company's folder) to the jobs marked
  `usesPreferences`.
- **Learn from my feedback** (`learn-preferences`) is a job that would suggest such
  rules from change requests. Its offer is in `lib/os/preferences/offer.ts`. It has no
  entry point in 1.14.0.

## Jobs

A job is a fixed task that runs the AI once, writes to one place, and leaves a diff.
`lib/company-commands/registry.ts` lists them, together with the department jobs in
`lib/os/departments/commands.ts`. `lib/company-commands/types.ts` explains each field.

`lib/company-commands/run-company-command-impl.ts` runs one:

1. Check the fields.
2. Refuse if the job is made to read outside text (`untrustedInput`) and the company's AI
   doesn't limit what a job may touch. `digest`, `sync-funnel`, `sync-finances` and
   `sync-content` aren't among these: they are marked `readsOutsideNotes`, because the
   notes they scan can quote outside text, and they run on any AI.
3. Take the company's run lock (`lib/company-commands/run-lock.ts`). Then, for a job that
   rewrites one file, refuse if an earlier change to that file is still unapproved
   (`hasWaitingChange`): step 5 would hide it.
4. Gather evidence (`lib/company-commands/prefetch/index.ts`). A failure releases the
   lock and starts nothing.
5. Save what the output looks like now, and which files were already changed.
6. Start the AI, detached, with a log. It outlives the page. Both `exit` and `error`
   release the lock.

Then `lib/company-commands/company-command-result-impl.ts` works out the diff, and
`lib/company-commands/commit-company-command-result-impl.ts` checks the real paths
again and commits exactly those files.

- **The same fields set the diff and the limit.** `outputKind` and `outputPath` decide
  what is compared and what the AI may edit, so the two can't drift apart. A job that
  declares `alsoWrites` may edit those paths too, and the review shows them. A job marked
  `untrustedInput` gets `outputPath` only, and a rerun after Ask for changes may edit
  only the document being revised.
- **Outside text is fenced.** `lib/company-commands/prefetch/untrusted-fence.ts` wraps
  it in a marker that is random for each run, so the text can't close it early. The
  fence belongs to the job that uses the text, not to the code that fetched it.
- **A dead lock is collected.** `lib/file-lock.ts` records the writer's process id and
  clears a lock whose writer has gone.
- **Ask for changes** (`lib/company-commands/revision.ts`) reruns a job and keeps the
  original "before", so the diff still shows everything.
- `lib/company-commands/risk-tier.ts` labels a result Low, Medium or High.

## The waiting tray

Nothing waiting for the user has a page of its own. `trayFor` in `lib/os/waiting.ts`
fills the "Waiting for your OK" tray at the top of the chat, and
`countWaitingApprovals` in `lib/os/pending-approvals.ts` is the one count behind every
badge. Both cover job results, suggested facts and drafted app actions.

When the company's level is Auto or Full access,
`lib/schedules/auto-commit-reviews.ts` saves finished job results each minute. It calls
`commitFinishedRun` (`lib/schedules/schedules-impl.ts`), which refuses, and leaves in the
tray with a reason:

- a job marked `untrustedInput` or `readsOutsideNotes`;
- a job marked `promisesReview` (`define-company` and `orientation`), whose screen says
  nothing is saved until the user approves it;
- a change to a field or record that people own;
- a session note that also changed company facts or a decision, or that proposes a fact
  change;
- an `apply-session-facts` run that also wrote a decision.

`apply-session-facts` without a decision has the company file as its own result, so it
saves itself. The last two refusals count only files that were clean before the run and
that no other pending review claims (`splitRunChanges`). If any other job also changed
files outside its own output, company facts included, or that couldn't be told, only its
output is saved. The other files stay as they are, uncommitted.

A daily schedule ticked to commit its own result is a second caller of
`commitFinishedRun`, at every level including Ask. Through it a job marked
`readsOutsideNotes` or `promisesReview` does save itself, but it refuses a result that
changed files outside its own output, or where that couldn't be told.

## Team runs

"Build with a team" is `lib/team/`. The controller is `lib/team/runner.ts`:

1. **Plan.** A planner writes a checklist, and the user edits it and presses Start.
2. **Build and check.** A builder changes files. A checker, in a new hidden chat, marks
   each line. Up to 3 rounds, plus 2 more on request (`lib/team/types.ts`).
3. **Settle.** Approve makes one commit. Undo restores the files the team changed and
   leaves alone any that changed since.

- `lib/team/roles.ts` holds the role instructions. A company can replace one with its
  own skill named `team-planner`, `team-builder` or `team-checker`.
- `lib/team/role-turn.ts` runs a role as a normal chat turn. The chat's own AI plays
  every role. Team runs were built for Claude Code; nothing in the runner limits them
  to it, and they haven't been checked on Codex or Antigravity.
- `lib/team/tree-state.ts` compares the folder before and after each turn, so a change
  made by a command is seen too. A planner that changed a file fails the run. A
  checker that did has its check thrown away.
- Real outside text (a web fetch, an MCP app) stops the run.
- `lib/team/live.ts` refuses ordinary chat messages in that company while a team works.
- Runs are stored by `lib/team/store.ts`, so one cut short by a quit can still be undone.
- This is a commit path of its own, besides `commitFinishedRun`. At Auto and Full access
  it saves by itself only if no command ran, no outside text came in, nothing under
  `definitions/` or `records/` changed, and every changed file was the builder's own and
  had no unsaved work in it.

## Skills

In the company's folder, `.agents/skills/<name>/SKILL.md` is the original.
`lib/skills/sync-agent-skills.ts` makes the copies that Claude Code (`.claude/skills/`)
and Kiro (`.kiro/skills/`) read, and records each in `.agents/mirror.json`. A copy
somebody edited is reported, never overwritten.

| File | What it does |
|---|---|
| `lib/portable-skills.ts` | Moves old `.claude/commands/` files into `.agents/skills/` |
| `lib/company-starter-packs.ts` | The packs a user can choose |
| `lib/vendored-skills.ts` | Pack skills copied from other projects: read-only in the app, updated as a set |
| `lib/import/scan.ts` | Finds skills from other AI apps on this computer; never changes them |
| `lib/skills/library.ts` | The app's own library of imported skills, `~/.alacran/skills/` |
| `lib/import/github.ts` | The only fetcher of third-party content: one public skill folder, pinned to a commit |
| `lib/hidden-text.ts` | Refuses invisible characters in names and imported text |

## Connected tools

The page is called **Apps** (`/system/connectors`). Its list is
`lib/os/connectors/integrations-catalog.ts`. There are five kinds of connection:

- **The user's own command-line tools:** `gog` for Google, `gh` for GitHub, `beeper` for
  chats. The app asks the tool; the tool holds the sign-in.
- **Outlook:** `lib/outlook/outlook.ts` drives a small command the app ships in
  `templates/tools/outlook-cli.mjs`. It holds its own sign-in.
- **Remote apps** (MCP servers): the ready-made list is `lib/mcp-presets.ts`. Only
  `https://` addresses are accepted.
- **Composio,** with the user's own key: `lib/composio/client.ts` is the only file that
  talks to it, and `lib/composio/settings-impl.ts` stores the key. The Social media group
  on the Apps page is this too: `lib/composio/social.ts` lists its apps, and marks the ones
  that also need the user's own developer app.
- **A Notion key,** for the whole computer or one company. `resolveCredential` in
  `lib/credentials/resolve.ts` reads the company's own first. Refresh is what uses it.

**What a chat knows about them.** `lib/connect/connected-apps.ts` asks Google, GitHub, Outlook and
Beeper the same questions the Apps page does and writes the answer into the session's
standing rules: which are signed in, as whom, and the command to use. This works on every AI
that can chat. A routine, Send later and a team's turn are told of none. An app connected
later is found by the next session; switching an online app on or off closes the company's
open sessions so the next message starts from the new list.

Online apps and Composio in chat, for Claude Code only:

1. `lib/tools/connected.ts` lists what is connected, and the company's settings say
   which of those the assistant may use.
2. `lib/tools/read-tools.ts` lists the calls known to be read-only. Those run without
   asking. Anything not on it counts as a write, and goes to `decide()` like any other
   tool. Among the ready-made remote apps only Figma has any.
3. `lib/tools/run-config.ts` writes a config for that one session and deletes it after.
4. Composio goes through a local relay (`lib/tools/relay-impl.ts`) with a one-run
   pass (`lib/tools/relay-tokens.ts`), so the AI never sees the key.
5. With nobody there, and in a team's turn, only the reads are loaded. A write is
   drafted as a card, stored by `lib/tools/actions-store.ts`. Approve
   (`lib/tools/approve-impl.ts`) runs that one call, once, with the arguments shown.

## Sharing between companies

A link lets one company's assistant read a little of another's. `lib/sharing/model.ts`
defines it: one-way, with three switches (summary, recent decisions, definitions).
Notes, records and keys can't be shared.

`lib/sharing/links.ts` stores links in `~/.alacran/company-links.json`.
`lib/sharing/shared-context.ts` reads the shared parts and fences them.
`lib/sharing/shared-file.ts` writes them to `state/shared-knowledge.md` in the
receiving company's folder, kept out of its git, and `lib/sharing/shared-sync.ts` keeps
that current.

## Records and departments

Records are files under `records/<department>/` in the company's folder.

- `lib/os/departments/registry.ts` builds the department list from the app's own, the
  user's (`definitions/departments.yaml`, in the company's folder, read by
  `lib/os/departments/definitions.ts`) and any other folder under `records/`.
- `lib/os/departments/records.ts` lists and reads a department's records;
  `lib/os/departments/mutations.ts` creates, edits, archives and commits.
- `lib/os/records/read.ts` and `lib/os/records/write.ts` handle the structured YAML
  records, such as leads and transactions.
- `lib/os/records/human-fields.ts`: a records file can name fields that only people
  change. An automatic save refuses a result that changes one. It doesn't notice a
  deleted record unless that record says `owner: human`.

## Terminal

Advanced mode has a real terminal in the app.

- `lib/terminal/sessions.ts` runs each tab as a process on the server, so tabs outlive a
  page reload. `components/terminal-workspace.tsx` asks the server which are running.
- `lib/terminal/workspaces.ts` stores named groups of tabs, each with its own AI if
  wanted. All five AI tools work here.
- `lib/terminal/company-stream.ts` sends every tab of a company over one connection, and
  `lib/terminal/stream-hub.ts` splits it up in the page. The page confirms what it has
  drawn, so a very chatty process is paused instead of freezing the window.

## Unattended work

`instrumentation.ts` starts one timer when the server starts. Every 60 seconds, and
once at launch:

1. Save finished job results where the company is on Auto or Full access, **then** start
   daily jobs that are due. The order matters: a new run would replace the "before" of
   an unsaved one.
2. Update shared knowledge files.
3. Send chat messages that were set for a time that has come.
4. Run routines that are due.

- **Daily jobs** (`lib/schedules/schedules-impl.ts`) go through the same function as the
  Run button. A missed one runs at the next launch that day. A schedule can be ticked
  to save its own result, but never for a job marked `untrustedInput`. One marked
  `readsOutsideNotes` can be.
- **Routines** (`lib/routines/run.ts`, `lib/assistant/routine-def.ts`) are questions asked
  in a new, unattended, read-only chat. There is no limit on how many a company has: at
  most three are answered at once, and one that is due waits, unstamped, for a free chat
  (a wait never counts as late). A run is recorded
  before it starts, so it can't happen twice, and one more than 180 minutes late is
  skipped. The definition lives in the company's folder; whether it is on is stored per
  computer.

Nothing runs while the app is closed.

## Security layers

Each of these stands alone. [`SECURITY.md`](../SECURITY.md) says what they promise.

1. **Local requests only:** `middleware.ts` and `lib/http/local-request.ts`.
2. **Inside the company:** `lib/path-guard.ts` compares real paths, so a link can't lead
   out.
3. **A known skill file:** `lib/resolve-known-skill.ts`, on top of the path check.
   `lib/file-ops-impl.ts` applies the skill rules to file operations. The chat's file
   editor is the one recorded exception, to the membership check only: it may save any
   text file in the company, with the path check, the `.agents/skills` rules and the
   refusals above still in force.
4. **What a job may touch:** `enforcesToolScope` and `untrustedInput`. This refusal is
   live: Kimi Code, Codex and Antigravity can't run a job marked `untrustedInput`.
5. **What a chat may do:** `decide()`, plus the list of denied reads that Claude Code
   enforces itself. At Full access the files those refuse shrink to
   `composio.json`, `voice.json`, `script-key.json` and the per-run temp folder.
6. **Small commits:** `lib/git-commit-file.ts` commits named files only, never
   everything that happens to be changed.

## State on disk

`lib/data-dir.ts` chooses the app's data folder: `~/.alacran` in the installed app on
every platform, `.data` in this repo under `npm run dev`, or `ALACRAN_DATA_DIR` when
set. It copies data from the pre-1.0 folders once and never changes them.

**The app's own data**

| Path | Holds |
|---|---|
| `~/.alacran/companies.json` | Registered companies |
| `~/.alacran/companies/` | Companies the app created. These are the user's own files |
| `~/.alacran/ai-executors.json`, `~/.alacran/avatars.json`, `~/.alacran/visible-runs.json` | Per-company choices |
| `~/.alacran/chats/` | Transcripts, chat settings, queued messages, chats' own copies of the files, and the default AI and level |
| `~/.alacran/company-runs/` | Each job's log, lock and "before" |
| `~/.alacran/team-runs/` | Team runs and their saved originals |
| `~/.alacran/memory-proposals/`, `~/.alacran/tool-actions/` | Facts and app actions waiting for an answer |
| `~/.alacran/company-links.json` | Sharing links |
| `~/.alacran/schedules.json`, `~/.alacran/schedules-last-run.json` | Daily jobs, and when each last ran |
| `~/.alacran/routines-on.json`, `~/.alacran/routines-last-run.json` | Which routines are on here, and when each last ran |
| `~/.alacran/terminal-workspaces.json` | Terminal groups |
| `~/.alacran/agent-runs/`, `~/.alacran/agent-worktrees/` | Background runs started from the Terminal |
| `~/.alacran/skills/`, `~/.alacran/mcp-pool.json` | Imported skills and tools |
| `~/.alacran/composio.json`, `~/.alacran/voice.json` | Composio key; assistant and voice settings |
| `~/.alacran/script-key.json` | The address and key `alacran-chat` uses. Only there while scripts are switched on |
| `~/.alacran/run-tmp/`, `~/.alacran/chat-scratch/`, `~/.alacran/assistant-workspace/` | Short-lived working files |
| `~/.alacran/trash/` | Chats and files deleted in the app |
| `~/.alacran/update-check.json`, `~/.alacran/update/` | The last version check; a downloaded Linux update |
| `~/.alacran/migration-1.0.json`, `~/.alacran/migration-chats-1.0.json` | One-time moves already done |

Files with two writers are split so each has one. For example, the page writes
`~/.alacran/schedules.json` and the timer writes `~/.alacran/schedules-last-run.json`.

**In the company's folder**

| Path | Holds |
|---|---|
| `definitions/ontology/company.yaml` | The company file |
| `definitions/preferences.md`, `definitions/departments.yaml` | Standing rules; the user's own departments |
| `definitions/integrations/assistant.yaml` | The assistant's name, granted apps and routines |
| `docs/decisions/`, `docs/retros/`, `notes/`, `records/` | The memory itself |
| `.agents/skills/` | Skills, with generated copies for Claude Code and Kiro |
| `AGENTS.md`, `CLAUDE.md`, `HANDOFF.md` | Working agreement, a pointer to it, and where things stand |
| `state/` | Generated files and chat uploads, kept out of git |
| `.env` | A key saved for this company only, kept out of git |

**Development**

| Path | Holds |
|---|---|
| `.data/` | The same as the first table, for `npm run dev`. Gitignored, so a company added in development doesn't appear in the installed app |

## Pages and redirects

`lib/os/nav.ts` is the menu. The real pages:

| Address | Shows |
|---|---|
| `/` | All companies |
| `/welcome` | First launch |
| `/c/<company>/chat/<chat>` | The chat, which is the company's home. Skills, the Files panel and the tray open inside it |
| `/c/<company>/records` | Records, by department |
| `/c/<company>/agents` | Company profile |
| `/c/<company>/activity` | What changed, from git |
| `/c/<company>/files` | All files and jobs. Not in the menu |
| `/c/<company>/terminal` | Terminal, in the menu in Advanced mode |
| `/system/connectors` | Apps |
| `/system/settings` | Preferences |

Everything else is an old address that redirects, so no old link breaks. Some are in
`next.config.ts` and the rest go through `legacyRedirect` in
`lib/os/active-company.ts`. `lib/redirects.test.ts` pins them.

**Advanced mode** (`lib/advanced-mode.ts`) is stored in the browser. A new install
starts with it off. It adds the Terminal, the Files panel, daily schedules, GitHub skill
import and Start empty. A new feature starts hidden in simple mode and is opened up on
purpose, never the reverse.

## Packaging and updates

[`docs/native-app.md`](native-app.md) describes the window and what each platform needs.

- **Linux:** `scripts/package-linux.sh` builds the `.deb`. It uses the system's Node. The
  server downloads and installs updates itself (`lib/updates/update-actions.ts`), after
  `lib/updates/verify-signature.ts` checks the release was signed with this project's
  key.
- **Mac:** the Mac shell bundles Node, shows the window and installs updates. The page
  finds it through `lib/updates/desktop-updater.ts`. `canAutoUpdate`
  (`lib/updates/can-auto-update.ts`) means "can this server install an update", so it is
  true on Linux only.
- **Windows:** no build exists.

## Tests

`npm test` runs Vitest (`vitest.config.ts`) in a plain Node environment: no browser, no
network, no real subprocess, no real clock. [`AGENTS.md`](../AGENTS.md) has the testing
rules. Three to know first:

- Pass a fake for every exec, spawn, file and clock function. One left at its default
  can write to your real data.
- Read the real bundled template when testing the template.
- Never let an automated test run a real AI to completion.

## Deliberately not abstracted

| Not built | Why |
|---|---|
| A browser-driving interface shared by all AIs | Only Claude Code has one (`claude --chrome`) |
| One permissions type for every AI | It would have to match the weakest. Each AI takes its limits differently, and `lib/executor-scope.ts` covers the one that needs a file |
| A general plugin or workflow format | Skills already are the portable format; a second would compete with it |
| A stored list of which packs a company has | `lib/vendored-skills.ts` works it out from the files, so it can't be wrong |

The related rule: **ship only what has been run end to end.** A flag seen in `--help` is
not a verified feature.

## Where to look first

| Question | File |
|---|---|
| Which companies exist? | `lib/get-effective-agents.ts` |
| What happens when I send a message? | `lib/chat-engine/sessions.ts` |
| Why did a card appear, or not? | `lib/chat-engine/policy.ts` |
| What does the AI know at the start of a chat? | `lib/chat-engine/seed.ts` |
| What can a job do? | `lib/company-commands/types.ts` and `lib/company-commands/registry.ts` |
| How does a job run? | `lib/company-commands/run-company-command-impl.ts` |
| Why did a result wait instead of saving? | `commitFinishedRun` in `lib/schedules/schedules-impl.ts` |
| Which AI, with which arguments? | `lib/ai-executors.ts` |
| Can this path be written? | `lib/path-guard.ts` and `lib/resolve-known-skill.ts` |
| Where is this stored? | `lib/data-dir.ts` |
| What runs with nobody there? | `instrumentation.ts` |
| Why is it like this? | [`CHANGELOG.md`](../CHANGELOG.md) |
