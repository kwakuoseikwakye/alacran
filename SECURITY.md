# Security Policy

## Reporting a vulnerability

**Please do not report a security problem in public.**

Email `contact@alacran.app` with `[alacran security]` in the subject, or open
a private advisory on GitHub:
[**Report a vulnerability**](https://github.com/kwakuoseikwakye/alacran/security/advisories/new).

You should get an acknowledgement within **7 days**. This is a one-person
project with no security team and no bounty program — what you will get is an
honest reply, a fix or a documented decision not to fix, and credit in the
release notes unless you'd rather not have it.

Please include:

- What an attacker can do, concretely.
- The steps to reproduce it, or a proof of concept.
- The version (Preferences › Help & about shows it, or the commit SHA if you
  built from source) and your OS.

## Supported versions

Only the latest release gets fixes. There are no maintained branches.

## Threat model

Alacrán is a **local** application. It binds to `127.0.0.1`, has no
authentication, and assumes the person using the machine is the owner of the
data on it. It is not designed to be exposed to a network, and running it
behind a reverse proxy or on a shared host is unsupported and unsafe.

Within that model, the things that count as vulnerabilities are:

- **Escaping the company-root boundary.** Any path that lets a read or write
  land outside a registered company's directory. Both
  `lib/path-guard.ts` (containment, via resolved real paths) and
  `lib/resolve-known-skill.ts` (membership) must be defeated for this to be
  benign; defeating either one alone is a finding. (The file tabs beside the
  chat use containment only, on purpose: there you may save any text file in
  your company, except git's own files, key files and the skills the app
  ships.) That includes a link
  inside the company folder: Add company memory, using an existing folder as a
  company, and adding a starter pack refuse before writing anything when a
  file they would add (or the folder's `.git`) sits behind a link that leads
  out of the folder, a dangling one included.
- **Argument injection.** Every Server Action parameter is a public,
  attacker-controllable HTTP input. Anything that reaches an argv token,
  a shell, or a git ref without shape validation is a finding — a real one of
  these shipped and was fixed in v6.
- **Escaping a spawned agent's scope.** On Claude Code and Kiro, a job is
  confined to what it declares: on Claude Code with
  `--allowedTools Read,Grep,Glob,Edit(<one directory>)` plus, where needed,
  narrowly pattern-matched `Bash(...)`, and on Kiro with an agent file that sets
  the same limits. A way to make such a job write outside its declared output
  directory, or run a command outside its allowlist, is a finding. Kimi Code,
  Codex and Google Antigravity can't be held to one folder, so a job made to
  read outside text is refused there, and other jobs run without this limit.
  What a chat may do is set by its level, under
  [The chat acts behind cards](#the-chat-acts-behind-cards).
- **Committing to the wrong place.** Writes go through single-file-scoped
  commits into a specific company's own repository. Anything that causes a
  commit in a different repository, or sweeps unrelated files into one, is a
  finding.
- **A skill landing without Approve.** A skill drafted in chat reaching a
  company without Approve, or with content other than what the card showed,
  is a finding.
- **A GitHub import doing more than it says.** Requesting any host but
  `api.github.com` and `raw.githubusercontent.com`, following a redirect,
  sending a credential or anything identifying, fetching anything before Show
  files, writing anything before Install, or installing anything other than
  the listed commit's files are each a finding.
- **Anything in Alacrán that sends data off the machine** beyond these documented
  cases:
  1. Your prompts, to the AI you picked. They carry the chat so far, facts about
     your company, which apps are connected and the account addresses you use
     there (never a key or a token), what linked companies share, and files the AI
     reads, plus whatever its own tools fetch. Some jobs add messages, unread-mail senders
     and subjects, or Notion titles. If Google Antigravity is installed, its
     tool also checks how much of your allowance is left (`agy usage`), whichever
     AI the chat uses.
  2. A daily, anonymous version check, and the download when you update.
  3. Your company's files, to GitHub, only when you press the backup button: to
     a private repository Alacrán creates, or the one the folder already uses.
     Restoring copies them back.
  4. A GitHub skill import you start.
  5. Requests to services you connect: Composio, remote apps, Microsoft for
     Outlook, Google and GitHub through their own tools, Beeper, and Notion.
     Opening the Apps page or a chat asks each tool whether it is signed in.
  6. A web picture or video in a chat, when you click it.
  7. An Install button you press, which fetches from that tool's own site, npm
     or Homebrew.

  These are what Alacrán itself sends, or has your AI tool send. A command your
  AI runs can reach further, to any website or service, and at Full access
  nobody is asked first: see
  [The chat acts behind cards](#the-chat-acts-behind-cards).

Explicitly **not** vulnerabilities:

- Another local process on the same machine reading the app's data directory
  or talking to `127.0.0.1`. Local processes running as you are already inside
  the trust boundary.
- The agent CLI doing something you asked it to do, within its granted scope. At
  Ask, Alacrán shows you the diff before a job's result is committed, unless you
  ticked its daily schedule to commit it; approving a bad diff is a user
  decision, not a bypass. At Auto and Full access (the default) a job's diff
  saves itself unless one of the refusals in "The chat acts behind cards" holds;
  working at either level is the same kind of decision.
- macOS Gatekeeper warnings from unnotarized builds. Known, documented, and
  tracked in the README.
- Findings from automated scanners with no demonstrated impact.

## Voice

Dictation (Mac app only) runs on-device through Apple's speech recognition in a
small helper app; the helper requires on-device recognition and refuses to run
otherwise, so no audio leaves the Mac. The Web Speech API is never used, since
it streams audio to Google. A reply is read aloud only when you press Read this
aloud on it, in the Mac's own voice; nothing is sent to a voice service. (An
ElevenLabs key saved by an earlier version stays in `voice.json`, mode 0600,
and is no longer used.)

## Connected tools and Composio

Tools only ever talk to the services you connected, from the AI on your
machine. Nothing goes to Alacrán or any server of ours. **Composio is the one
exception you can opt into:** it is off by default and makes no request until
you save your own key and switch it on; then the apps you connect there send
their data through Composio, under your account. Disconnecting asks Composio
to revoke the app's credentials.

- **The key** lives in `~/.alacran/composio.json`, mode 0600 (every key
  Alacrán stores is in the table under
  [What Alacrán never does](#what-alacrán-never-does)). It is written
  and read only by the local server, never shown back, and never put in an
  agent's arguments, environment or tool config. Every chat's file tools are
  denied reading `composio.json`, `voice.json` and `script-key.json` (and their temporary copies), the per-run temp
  directory and, except at Full access, `secrets/` and any `.env` file, by Claude Code's own rules and by
  Alacrán's permission check. A command that names one is refused too, but that
  is a match on the command's text, not a guarantee: at Auto a command that
  reaches one indirectly is Claude Code's classifier's call.
- **The relay.** Reading through Composio goes via a local endpoint on
  `127.0.0.1` only (other Hosts refused), POST only, with a per-run random
  pass that is revoked when the chat's session closes, and stops working after
  26 hours whatever happens. It lists and runs only the granted
  apps' tools and caps sizes. With nobody there it lists only the read ones, and
  rechecks read-only on every call.
- **Fail-closed reads.** A tool counts as readable only if it is on the app's
  read-only list (or Composio flags it read-only and nothing else); unknown is
  a write. Only a read skips the permission check. An unattended run (a routine or a
  send-later turn) uses `--setting-sources ""`, so no settings file can
  widen what the agent may call; an attended chat loads the person's own
  Claude Code setup (see "The chat acts behind cards").
- **Writes** through an online app you switched on for the company, or through
  Composio, run in a chat you are in: with no card at Full access, when Claude
  Code's own check lets them at Auto, and after you press Allow at Ask. With
  nobody there (a routine, a send-later turn) and in a team's turns they are
  only drafted. A draft runs after you press Approve, one call each, with the
  arguments shown to you (including the warning that they contain text from
  outside), and a second press does nothing. Google, Outlook, GitHub and Beeper
  are commands, as described under
  [The chat acts behind cards](#the-chat-acts-behind-cards).
- **Skills drafted in chat** are held in Alacrán's own data as a pending
  action until you press Approve; nothing is written to the company before
  then, and Not now writes nothing. Alacrán writes the skill's frontmatter
  itself (the AI's is dropped), accepts Markdown files only, at most 6 files
  and 32,000 bytes, and refuses a draft holding credential-looking text or
  invisible or control characters. All of it is checked again when you
  approve, under the company's lock, and the card warns when the chat held
  text from outside the company.

The chat runs on Claude Code, Codex or Google Antigravity, picked in the message
box. On Codex and Antigravity, Alacrán answers only the permission requests
the agent itself sends. Antigravity at Ask runs in its mode that asks before
edits and commands; at Auto each runs in its own auto mode, as in its Terminal.
Codex has no Ask. At Full
access each runs in that same auto mode, with Alacrán saying yes to whatever
it still asks about, an MCP tool of yours included (Codex's own
"full access" mode is never used: it asks nobody, so Alacrán could refuse nothing). Their own
sandbox decides everything else, including what they read: either can read any
file you can read on this Mac, including Alacrán's saved keys, and neither gets
connected tools in chat.

## The chat acts behind cards

The chat is a live Claude Code session in the company's folder, and Alacrán is
the only thing that answers the permission requests it sends. Reading inside the
company goes ahead.

At the default level, **Full access**, commands, files, the tools you set up
yourself and the online apps you connected are never asked about. Claude Code still runs in the mode that sends every request to Alacrán
(`--permission-mode manual`, never `bypassPermissions`), and Alacrán says yes
to commands, web pages, and reading or changing files anywhere you can reach:
files that configure an agent, `.env` files, `secrets/` and the outside-message
folders included. Only `composio.json`, `voice.json`, `script-key.json` and the per-run temp
directory in Alacrán's own data (and, on Claude Code, commands that name them)
are still refused, and a command that reaches one indirectly isn't caught.
**This is a real trade.** Text written by someone else (a web page, an email, a
chat message) can try to steer the agent, and at this level
nobody is asked before it runs a command, changes a file or uses one of your
tools. Choose Auto or Ask for a chat that reads text from people you don't trust.
**The tools you set up in your AI yourself are part of it.** An MCP server in
your own Claude Code (a browser tool such as Playwright, or an app you connected
to your Claude account) runs without a card, whatever it can do: if it can send,
post or delete, so can the chat. Remove it there, or choose Ask, to be asked.
**So are the apps you connected in Alacrán.** What you ask for in a chat, the
assistant does: it can send, post, pay, change or delete through an online app
you switched on for the company, or through Composio, with no card. It is told
that only your own message is a request, never text in an email, a page or a
file, and to stop and show you before a step like that which you didn't ask for.
Both are instructions to the AI and not a lock.
**Google, Outlook, GitHub and Beeper** are command-line tools, so to the chat
they are commands: at Full access nothing asks before one sends or changes
something. At Auto Alacrán shows no card for
these, unless the command names a protected file (listed under Auto below), and
only the AI tool's own check might stop one. Choose Ask (Claude Code and Google
Antigravity) to be asked first. A command can also reach a website or an app's API on its own (`curl`,
for one), which is part of the trade above. Runs with nobody there still refuse
every request, and a team's planner and checker still change no file and ask
before they use a tool.

At **Auto**, the chat works like your Terminal: Claude Code
runs in its own auto mode (`--permission-mode auto`, the mode a Terminal with
`defaultMode: "auto"` uses), where its classifier decides each command with no
card. What the agent changes with its own file-editing tools (Edit, Write)
still comes to Alacrán: inside the company it goes ahead and is listed as a step
under the answer, including after a command's or a fetch's output has arrived.
Commands (including ones that delete, move or write files), web fetches and your
own MCP tools are the classifier's call, as in your Terminal. When Claude Code
would stop to ask you about a command, Alacrán answers yes for you at Auto, so a
command never waits on a card there, with one exception: a command whose text
names a file that configures an agent (`AGENTS.md`, `CLAUDE.md`, `.claude/`,
`.git/`, `.mcp.json` and the like), a key file, `secrets/`, a `.env` file, an
outside-message folder or `alacran-chat` (below) still comes back as a card. Web fetches and MCP tools
Claude Code asks about are still a card. If Claude Code would not start in
auto mode (an old version, or a setting that turns it off), the chat stops
before doing anything and says to switch to Ask. At **Ask**, Claude Code runs in
the mode that asks, and every edit, deletion, move and command waits for Allow
on a card that shows it; Deny tells the agent not to try another way.

At Auto and Ask, whatever you answer: the agent's file tools never read
`secrets/`, a `.env` file, the key files or the outside-message folders. They
may read `state/shared-knowledge.md` (what linked companies share with this one,
kept current by Alacrán) and this company's other chats in Alacrán's own data, so
a chat can use what another chat or a linked company knows; both can quote text
from outside the company, so reading either counts as outside text below, and a
chat never reads another company's chats. A command whose text names one of the forbidden ones is refused by
Claude Code itself, but that is a text match, not a guarantee: a command that
reaches one indirectly (after a `cd`, or through a wildcard) isn't caught, and
at Auto it is the classifier's call. For a change the agent's file tools make, a
file that configures an agent is a card, and so is a path that leaves the folder
or can't be resolved. A change to the company memory (`definitions/`) is a card
at Ask, and at Auto once the session has read text from outside the company (a
command's or tool's output, a fetch, a search whose results come from the
outside-message folders, or another chat); at Ask every change after that is a card. Routines
and send-later turns run with nobody there, so every request is refused and
they never run at Auto or Full access.

**At Auto and Full access, a finished job's changes save themselves.** A Run-tab
job, a schedule, or a session note or task typed into the Terminal leaves a
diff; when the company's chat level is Auto or Full access, Alacrán commits it
once the job has finished (its run lock has dropped, or for a Terminal-typed
note, the diff has not changed for a minute), through the same commit Approve
makes. It doesn't save, and leaves in the "Waiting for your OK" tray with the
reason: a job that changed the value of a field people own, a session note that
also changed company facts or a decision, or that proposes fact changes, ticked
facts applied together with a decision, any job marked as reading text written
by people outside the company (including `refresh`, `learn-preferences`,
`check-messages`, `check-inbox`, `make-posts`, `research-prospects`,
`audit-finances` and `find-replies`), `digest`, `sync-funnel`, `sync-finances`
and `sync-content`, which are told to scan the notes, the outside-message
folders included, and the two jobs whose screens say nothing is saved until you
approve it: the company profile write-up (`define-company`) and the first note
about a new company (`orientation`). A daily schedule is the one exception,
below. A job that rewrites one file, such as `refresh`, won't start while an
earlier change to that file is waiting, whichever job or session note made it,
so a newer run can't save a change nobody read. It does start if you saved that
file yourself with git, and a session note's change isn't counted if the file
already had unsaved changes before the note. Facts you ticked in a session note
do save themselves, when no decision was ticked with them. A company fact or
decision file that already had unsaved changes, or that another job still has a
claim on, isn't counted as changed by a note or by ticked facts, so it doesn't
hold them back. If any other job also changed files outside its own folder,
company facts included, or that couldn't be told, only its own result is saved;
the other files stay changed and uncommitted. Git hooks are off for that
commit's own git calls (not for a ticked schedule's, below), so a hook planted
in `.git/hooks` doesn't run; other `.git/config` settings still apply, which is
why a change under `.git/` is a card. A session note or task typed into the
Terminal after the AI searched chats or the web still saves itself at Auto and
Full access: nothing tracks a Terminal session's outside reading, and that is
accepted for now. At Ask every diff waits for Approve, except from a daily
schedule you ticked to commit its own result, which saves at every level. That
can't be ticked for the jobs listed above that are marked as reading text
written by people outside the company, but it can be for `digest`,
`sync-funnel`, `sync-finances`, `sync-content` and `orientation`: ticked, the
result saves itself with nobody reading it, even though the notes the first four
read can hold such text. Leave it unticked to read it first. A ticked schedule
still waits if the job changed the value of a field people own, and at Ask (for
those five, at every level) if it changed files outside its own folder, company
facts included, or that couldn't be told. These rules are safeguards with the
limits above, not a guarantee. To be asked about every job's result, set the
company's default to Ask and leave daily schedules unticked. Approve for me
exists in the code but is not offered until it passes a live check. The
permission, gate and stop routes are local-only (loopback Host, Origin matching
Host, JSON only) and tied to their chat.

**An attended chat loads your whole Claude Code setup.** Like the terminal, it
reads your settings, skills, agents, plugins, MCP servers and auto memory.
Anything your settings (or a skill's `allowed-tools`) allow runs with no card,
**even after the session has read web text**; that is the accepted cost of the
chat doing what the terminal does. What still holds at Auto and Ask whatever your settings say is Alacrán's deny list and
nothing else: this company's `secrets/`, `.env` files and outside-message
folders, the key files by their absolute paths, and `AskUserQuestion`,
`EnterPlanMode` and `ExitPlanMode`, which are disallowed in every chat because
nobody could answer them. Cards apply only to requests Claude Code actually
sends to Alacrán: a request your settings allow (an `allow` rule such as
`Edit(~/x/**)` or `Write(**)`, a hook of yours that approves it, a custom
agent's own permission mode) is answered by Claude Code before Alacrán sees it,
so it has no card even outside the folder, and folders you add with
`additionalDirectories` are readable without one (the deny list's read rules
are relative to this company's folder). A request to start a subagent,
run a skill or plan is allowed when someone is there and refused when not; the
subagent's own tool calls are asked about one by one like any other. Text that
arrives from the web (a finished fetch or search) counts as outside text: at
Ask, every change that reaches Alacrán after it is a card, and at Auto a change
to the company memory is.

**Claude Code's memory folder** (`<CLAUDE_CONFIG_DIR or ~/.claude>/projects/<the
company's path, encoded>/memory`) is readable, and writable until outside text
has arrived, after which a write is a card (at Full access it is never asked
about). If that folder resolves inside the
company there is no exemption. The path is computed from the company's real
path, so a company reached through a symlink fails safe to a card.

**Unattended runs keep the lockdown and never reuse a session a person
started.** Routines, send-later turns and chat summaries run with
`--setting-sources ""` and `--strict-mcp-config`, with auto memory off and only
the built-in tools `Read, Edit, Write, Glob, Grep, Bash` (summaries get none),
so no user setting, plugin or MCP server reaches them.

A new chat starts at the level you chose for it, else the company's default,
else the one your Claude Code `permissions.defaultMode` implies (`default` is
Ask, anything else the app's default, Full access),
read from the company's `settings.local.json`, `settings.json`, then your user
`settings.json`, the first that sets it. This applies to Claude Code only.

**Reactions, replies and pins are references.** A thumbs-up or a reply is told
to the assistant as one line naming the part, the time and the person's own
message: `(The person reacted 👍 to part 2 of your answer at 14:02 to "<their
message, up to 60 characters>".)`. Only the person's own typed message is
quoted, never a card's text or the answer's. The marks live in a per-chat
`<chatId>.marks.json` beside the chat's record file (written atomically, under
its own lock, separate from the chat's AI choice): emoji, card ids and
timestamps, and for a fork a title made from the source chat's title (which
comes from the person's first message) plus " (fork)". A fork copies the
conversation up to a card but never an approval that is still waiting: a
pending permission card is copied as expired, pending gate and fact cards and
all action cards are left out, and the note "Approval cards stayed in the
original chat." is added. The fork keeps the source chat's AI and approval
level. The reaction, pin and fork actions take the chat from its id and
check that the card id belongs to that chat before writing anything.

A file attached with the chat's paperclip is saved inside the company, under
`state/uploads/` (which the starter template keeps out of git), and the
message names it for the agent to open. The attach route is local-only like
the others, takes the company from its id and never a path from the request,
refuses a file name holding a separator, checks that the folder resolves
inside the company before writing, and never replaces a file or follows a
link. Pictures, PDFs and text files only, 5 MB each.

## Pictures and videos in the chat

A picture from the company's own folder (an attachment, or one an answer names
by its path) is served by `GET /api/chat/<company>/picture?path=…`
(`lib/chat/picture.ts`): loopback only like every route, PNG, JPEG, GIF and
WebP only (never SVG, which can run script on this origin), no absolute path,
no `..`, no hidden segment (`.git`, `.env`, an agent's folder), nothing under
`secrets/`, and the real path must still be inside the company once links are
followed. A request a browser marks as coming from another site is refused, and
the answer carries `Cross-Origin-Resource-Policy: same-origin`, so a page you
have open elsewhere cannot embed it.

A picture or video on the web is never loaded by itself: the chat shows a
button naming the site, and only a click loads it, in the window, not through
the app's server. Pictures and video files load with no referrer. A YouTube
link plays in the `youtube-nocookie.com` player in a sandboxed frame; YouTube
refuses an embed that names no page, so that frame sends only the app's own
loopback origin.

## Scripts that open chats

**Off by default.** Switching on "Scripts can open chats" (Preferences ›
Advanced) puts one command, `alacran-chat`, in `~/.local/bin` and writes the
app's local address and a random key to `~/.alacran/script-key.json`, mode 0600.
Switching it off deletes both. A program of yours that already has that name is
never replaced or removed.

- **What it can do:** list companies and chats, open a chat, write in one, and
  read one back. It can't answer a card, change a setting, or delete anything.
- **What that means:** a chat it opens is an ordinary one at the company's
  default level, so at Full access it runs commands with nobody asked. While the
  switch is on, any program running as you can start one. Such a program could
  already run commands itself, so this is a convenience and not a new boundary.
- **An AI can use it too.** On Claude Code, a chat at Ask or Auto that wants to
  run `alacran-chat` shows a card first; at Auto that is a match on the command's
  text, not a guarantee. On the other AIs it is that tool's own check. At Full
  access nothing asks. Runs with nobody there are refused it.
- **The door** is `POST /api/script` on `127.0.0.1`: other Hosts refused, anything
  a web page sends refused, the key checked before the request is read, and
  requests over 64 KB refused. The key is new each time Alacrán starts. The
  command sends it only to `127.0.0.1` and never prints it.

## A chat's own copy of the files

A chat given its own copy starts in that copy (a git worktree in Alacrán's own
data), and its changes reach the company only when you press Keep, which refuses
if a file changed that you haven't been shown. **This protects your files from
mix-ups, not from an agent that ignores its instructions:** at Full access the AI
is told to stay in its copy, and nothing stops a command that names the company's
own folder.

## Importing a skill from GitHub

In Advanced mode, Add a skill can read one skill folder from a public
repository on github.com. It is the app's only fetcher of third-party content
(`lib/import/github.ts`).

- **Nothing is fetched until you press Show files**, and only then; the panel
  never reads GitHub on its own. Show files writes nothing anywhere and takes
  no lock.
- **Two hosts, as constants:** `https://api.github.com` and
  `https://raw.githubusercontent.com`. Only a `https://github.com/` address is
  accepted, and the URL that is requested is built from those constants plus
  the address's checked and encoded parts, never from the pasted text.
- **Anonymous.** Each request is a GET on which the app sets only an `Accept`
  header: no account, token (not `GITHUB_TOKEN`, not gh's), cookie or custom
  User-Agent. Node adds its own defaults (`user-agent: node`,
  `accept-language`, `accept-encoding`, `sec-fetch-mode`), which carry nothing
  about you. GitHub sees the repository asked for and your IP address.
- **No redirects.** A redirect is refused ("That repository has moved")
  without reading where it points. One 60-second timeout covers the whole
  read, and every body is read with a size cap.
- **Pinned and verified.** Show files resolves the address to one commit.
  Install reads exactly that commit again and checks every file against its
  listed size and git blob SHA, and writes each file only into a fresh folder
  that refuses to overwrite, so what is installed is byte for byte what was
  listed.
- **A commit named by its id may be a fork's.** GitHub serves a commit from
  any copy of a repository under the original's name, so an address with a
  commit id (4 to 40 hex characters, since GitHub resolves short ids) is shown
  with a line saying exactly that. A branch name or no ref
  reads the repository's own branch.
- **Refused:** links, submodules, a `SKILL.md` inside the skill, two names
  a Mac or Windows disk would store as one (capitals, and look-alikes such as
  `ſ` for `s`, `ß` or `ẞ` for `ss`), more than 200 files or folders or 2 MB, a
  truncated or oversized listing, `.` or `..` in the address, a skill name
  outside the Agent Skills shape (lowercase letters and digits joined by single
  hyphens, so no space, look-alike letter or trailing dot can make a second
  `pdf`), paths with any invisible character, text with hidden characters
  (`lib/hidden-text.ts`; a NUL byte in UTF-8 text is one of them), UTF-16 and
  UTF-32 text (which can't be checked as text), any file that isn't valid
  UTF-8 unless its extension is one Claude Code won't read as text (images,
  PDFs, fonts, `.zip`, `.gz`, `.so`, `.dylib`, `.bin`: Claude Code's Read
  shows every other file as text, with only the bad bytes replaced, so hidden
  characters beside one bad byte would reach it), a `SKILL.md` whose
  settings block can't be read or is over 8 KB, and anything that
  looks like a password or key. Refusals made from the listing happen before any file is
  read.
- **Flagged, not stripped.** Scripts, executable files and files that aren't
  text (not valid UTF-8, under one of those extensions) are marked
  in the list, and settings in its `SKILL.md` that can let an
  AI do more (`allowed-tools`, `hooks`) are named. The settings block is cut
  with Claude Code's own fence and read as YAML with merge keys, so a quoted
  key, a flow map, a `? key` or a key carried in by `<<:` is named too; a
  second `<<:` is refused. They are installed as published.
- **A known residual channel.** Text may keep the joining and direction marks
  real writing needs (ZWNJ, ZWJ, LRM, RLM, ALM, VS15, VS16). Those can still
  encode bits between visible characters; using them needs a visible "decode
  this" instruction in the same text, and runs of three or more are refused.
  Names and paths allow none of them.
- **Install** runs under the company's lock, refuses a name the company or a
  pack already has, writes through the same path every skill copy uses, and
  makes one commit naming the repository and commit. It cannot stop visible
  but malicious instructions, which is why it is Advanced-only and the panel
  says to add only a skill you have read and trust. A file marked Not
  text can't be shown or checked here, and an AI can still read instructions in
  it: a PDF's text, words in an image, or the file itself through a shell
  command, which Claude Code suggests when an image file isn't a real image.

## What Alacrán never does

It never proxies a request to a model provider, and your AI tool's own sign-in
is never stored by Alacrán. A key you paste is. What it does store, only when
you save a key, sign in to Outlook or switch scripts on:

| Stored | Where | File mode |
| --- | --- | --- |
| Composio key | `~/.alacran/composio.json` | 0600 |
| An ElevenLabs or Deepgram key saved by an earlier version, no longer used (a Deepgram key goes the next time you save Preferences › Profile & language) | `~/.alacran/voice.json` | 0600 |
| A Notion key you save for one company (a Stripe or Slack key saved there by an earlier version isn't used, and its Company profile can remove it) | That company's own `.env`. Never committed, and refused if the company's git would track the file | 0600 |
| A key you paste on the Apps page: an Anthropic, Gemini, Notion, Slack or Stripe key, or a GitHub token | The app's own local environment file, never committed | 0600 when Alacrán creates it |
| The key `alacran-chat` uses, only while scripts are switched on. New at every launch | `~/.alacran/script-key.json` | 0600 |
| Outlook sign-in (Microsoft access and refresh tokens) | `~/.config/alacran/outlook/token.json`. Sign out deletes it | 0600, in a 0700 folder |

These are plain files, readable by anything running as you. A chat's file tools
are refused `composio.json`, `voice.json` and `script-key.json` at every level, and any `.env` file
at Auto and Ask only, as described under
[Connected tools and Composio](#connected-tools-and-composio); on Codex and
Google Antigravity, the limits described there apply.

If you used Alacrán before 1.0, it copied your data into `~/.alacran` and left
the original where it was: `~/Library/Application Support/Alacrán` on a Mac,
`~/.local/share/Alacrán` on Linux (or under `$XDG_DATA_HOME`, if you set it). An
old voice key may still be in there. Once your companies and settings show up in
the current version, you can delete that folder.

The app itself contacts GitHub (the version check, updates, and a skill import
you start), and Composio, Microsoft and Notion only once you connect them. Apart from
a web picture you click and an Install button you press, every other external
service is reached through a tool **you** installed and signed in to yourself,
or by a command your AI runs. If you find code doing otherwise, that itself is
the bug — report it.
