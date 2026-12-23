<div align="center">

<img src="landing/logo.png" alt="Alacrán" width="110" />

# Alacrán

**Give your AI a memory of your business, on your own machine.**

Free and open source. No account, no cloud, no telemetry.

[![CI](https://github.com/kwakuoseikwakye/alacran/actions/workflows/ci.yml/badge.svg)](https://github.com/kwakuoseikwakye/alacran/actions/workflows/ci.yml)
[![Download](https://img.shields.io/github/v/release/kwakuoseikwakye/alacran-releases?label=download)](https://github.com/kwakuoseikwakye/alacran-releases/releases/latest)
[![Licence: MIT](https://img.shields.io/badge/licence-MIT-blue)](LICENSE)
![Platforms](https://img.shields.io/badge/macOS%20%C2%B7%20Linux-lightgrey)

[Install](#install) | [Screenshots](#a-look-inside) | [Quick start](#quick-start) | [How it works](#how-it-works) | [Privacy](#privacy) | [Development](#development) | [Changelog](CHANGELOG.md)

<br />

<img src="docs/readme/home-1200.webp" alt="Alacrán's home screen: the company chat, with an answer citing the files it read and a Save card waiting for Keep, Change, or Discard" width="880" />

<sub>Sample company, sample data.</sub>

</div>

---

Every new AI chat starts as a stranger. It doesn't know what your business sells, who your customers are, or what you decided last month — so you end up retyping the same background paragraph before it can do real work.

Alacrán fixes that locally. Describe your business once and Alacrán keeps it in plain Markdown and YAML files inside a git folder **you** own. Before each task, it hands the right context to your own AI coding tool, and shows you what changed before committing. Everything runs on a local Next.js server on `127.0.0.1` inside a native desktop window — no account, no licence key, and no hosted server your data can reach.

## Install

**macOS** (Apple menu › **About This Mac** to check *Apple M1–M4* vs. *Intel*):

| Your Mac | Download |
|---|---|
| Apple Silicon (M1 or newer) | [**Alacran-arm64.dmg**](https://github.com/kwakuoseikwakye/alacran-releases/releases/latest/download/Alacran-arm64.dmg) |
| Intel | [**Alacran-x64.dmg**](https://github.com/kwakuoseikwakye/alacran-releases/releases/latest/download/Alacran-x64.dmg) |

Drag **Alacran** into Applications, then run this once in Terminal before opening it:

```bash
xattr -cr "/Applications/Alacran.app"
```

Builds are ad-hoc signed but not notarized yet, so this clears the quarantine flag your browser attaches to downloads (avoiding the false *"Alacrán is damaged"* prompt). You only run it once; future in-app **Update & Restart** downloads aren't quarantined. *(Adding notarization is a certificate contribution, not code — see [issues](https://github.com/kwakuoseikwakye/alacran/issues).)*

**Debian / Ubuntu:**

```bash
curl -LO https://github.com/kwakuoseikwakye/alacran-releases/releases/latest/download/Alacran.deb
sudo apt install ./Alacran.deb
```

Then launch **Alacrán** from your applications menu. Prefer building from source? See [Development](#development).

- **Updating:** Alacrán checks once a day for a new release and shows an **Update & Restart** banner (swaps the bundle automatically on macOS; installs via `pkexec` on Linux). Set `ALACRAN_NO_UPDATE_CHECK=1` to disable the check.
- **Uninstalling:** On Linux, `sudo apt remove alacran` keeps data and `sudo apt purge alacran` removes `~/.alacran` app state while keeping `~/.alacran/companies`. On macOS, run `bash scripts/uninstall-macos.sh` or move `/Applications/Alacran.app` to Trash and clean `~/.alacran` — your companies in `~/.alacran/companies` are always left intact unless you delete them yourself.

## A look inside

Every screenshot shows a made-up sample company, never real user data.

<table>
  <tr>
    <td width="50%"><img src="docs/readme/skills-1200.webp" alt="Skills panel opened beside the company chat, showing custom and starter pack skills in .agents/skills" /><br /><sub><b>Skills beside the chat.</b> Open <code>.agents/skills</code> next to your conversation to read, edit, create, or import skills as scoped git commits.</sub></td>
    <td width="50%"><img src="docs/readme/preferences-1200.webp" alt="Preferences grouped into You, AI, Your data, and App" /><br /><sub><b>Preferences.</b> Grouped into You, AI, Your data, and App — from language and ready agents to storage, backups, and updates.</sub></td>
  </tr>
</table>

## What's in the app

- **Full-page company chat on Home.** Each company has one assistant that works across **Claude Code**, **Codex**, and **Google Antigravity** (chosen per chat or as the company's default in the picker in the message box, showing readable agent names, models, effort, and how much of each AI's usage limit is left; a line under the box shows what is left on every AI at once, and each answer says how long it worked and marks where the chat changed AI). Type `@` in the box to point at one of the company's files, or `/` to run one of its commands or skills: it works the same on every AI, and with Build with a team, because Alacrán writes them out before the AI sees your message. It looks up files in your workspace before answering — citing them as clickable chips — knows your company's other chats by title so it can read them when asked, re-reads shared knowledge (`state/shared-knowledge.md`) from linked companies, and runs company skills directly. New business facts appear as **Save cards** (**Keep**, **Change**, or **Discard**; each Keep writes one scoped commit), while other pending items tuck into the **Waiting for your OK** tray at the top of the chat (which closes on outside click or Escape, and clears multi-document runs in one **Approve**).
- **Full access, Auto, Ask, and the five human gates.** Chats default to **Full access**: the assistant runs commands and reads or changes files with no Allow or Deny cards, and a connected app still asks. Send more messages while it answers and they queue, like in a terminal; an answer that was cut off has a **Continue** button. Switch the message box to **Auto** for a few more checks, working like your Terminal: in-company edits, commands, and read-only checks on instruction files, skills and AI notes proceed without prompts, while edits to AI config, outside paths, or `definitions/` after reading outside text stop for **Allow**, and commands naming secrets, `.env`, or outside-message folders are refused. Switch it to **Ask** (Claude Code and Antigravity; Codex has no Ask) to approve every edit and command on a card. Across every mode, the assistant always pauses at five human gates: money, promises/contracts, irreversible operations, publication, and credentials/access.
- **Everyday chat tools and fluid motion.** Attach images, PDFs, or text files; react, reply, pin, copy, fork, or read replies aloud with your Mac's offline voice; dictate on-device on macOS; set a chat up like a bot (its own name, icon, AI, starting department or skill, and a standing instruction, all on the one company memory); pin, rename, archive, delete (to Alacrán's recoverable trash), or full-text search chats from the sidebar; view message timestamps; **Summarize earlier messages** to compact long threads; and pick up where you left off across restarts. Interface elements respond to presses, dialogs spring open, panels slide, pages blend, and replies stream word by word (disabled automatically under Reduce Motion).
- **Build with a team.** Toggle **Build with a team** in the message box (Claude Code, git-backed companies) to turn a request into an editable checklist. A builder and a checker take turns for up to 3 rounds (plus 2 more on demand) and end with a single diff card to **Approve** (one commit) or **Undo** (restores team changes without touching edits you made yourself).
- **Skills beside the chat.** Click **Skills** under the message box to slide `.agents/skills` open alongside the chat. Read, edit, or create skills (each change is a scoped commit in the company repo synced across AI adapters), add skills from Alacrán's packs or other AI apps on your Mac, turn a thread into a skill (**Make a skill from this chat**), or preview and install a public GitHub skill folder in **Advanced mode** (inspecting code/executable flags before anything is written).
- **Files beside the chat.** In **Advanced mode**, **Files** under the message box opens the company's folder beside the chat. Click a file and it opens as a tab in the top bar, in line with the back and forward arrows and next to the chat's own tab, where you can edit it and **Save** (each save is a scoped commit, and nothing is saved over a version your assistant wrote meanwhile); `@` beside a file mentions it in your message.
- **Company profile, routines, and jobs.** Start a company from 7 starter packs (General purpose, Software engineering, Sales, Marketing, Customer support, HR & People, Leadership), adopt an existing folder, or start empty in Advanced mode. **Company profile** holds your business summary (with Edit), default AI, granted tools, and up to 5 scheduled read-only **Routines** (posted as unread chats; paused until enabled per computer). Scoped jobs (`digest`, `decision`, `retro`, `refresh`, `check-inbox`, `check-messages`, `handoff`) run on demand or on a daily schedule in Advanced mode — saving automatically on Auto unless they touch outside text or protected files.
- **Connected tools and Preferences.** Add remote `https://` MCP servers (Figma, Canva, Lovable, Docusign, Vercel, freee) or switch on optional **Composio** with your own key, which is also how the **Social media** apps connect (Instagram, Facebook, LinkedIn, YouTube, TikTok, Reddit, Pinterest, Discord, X, Threads; X and Threads need your own developer app); granted tools work in Claude Code chats (reads proceed; writes draft an Approve card). **Preferences** organizes settings into **You** (profile & language), **AI** (agent readiness with install/sign-in actions, skills library, connected tools), **Your data** (storage, company list, private GitHub backup), and **App** (updates, Help & about including macOS dictation/mic reset, and Advanced mode).

## Prerequisites

Alacrán runs local command-line tools that you install and sign into yourself — it never proxies model requests or stores provider credentials on your behalf.

- **[Node.js](https://nodejs.org/).** Bundled inside the macOS app; pulled automatically (`>= 18`) by `apt` on Linux; building from source requires Node 20+.
- **Git.** Every company is a git repository and writes go through real commits.
- **One AI tool.** Onboarding checks your setup and installs [Claude Code](https://docs.claude.com/en/docs/claude-code/overview) from a button (needs a Claude account). **Codex** (`npm install -g @agentclientprotocol/codex-acp` for chat) and **Google Antigravity** also run in chat; **Kiro** and **Kimi Code** run in the built-in Terminal.
- **Optional:** [`gh`](https://cli.github.com/) for private GitHub backups, and [`gog`](https://gogcli.sh) (`brew install gogcli`) if you run `check-inbox` or `triage-email` from a terminal.

## Quick start

1. **Check your AI tool.** On first launch, Alacrán checks which AI CLIs are installed and signed in, offers a one-click install for Claude Code, and lets you import existing skills from other AI apps on your Mac (originals stay untouched).
2. **Create or add a company.** Pick a name and starter pack, adopt an existing folder, or clone a GitHub backup.
3. **Chat on Home.** Ask about your business, tell it something new and review the **Save card** (**Keep** commits one file), or click **Get Started** for a plain-language tour of what is set up.
4. **Open Skills or build with a team.** Slide **Skills** open beside the message box to customize workflows, or toggle **Build with a team** for multi-step checked edits.

See [`landing/how-to-use/`](landing/how-to-use/index.html) for a longer step-by-step walkthrough.

## How it works

```mermaid
flowchart TD
    You(["You, in the Alacrán window"]) -->|"chat or click Run"| App
    Clock(["A daily schedule or routine<br/>(while Alacrán is running)"]) -->|"starts the same job"| App

    subgraph Machine["Your machine, and only your machine"]
        direction TB
        App["Alacrán<br/>local Next.js server on 127.0.0.1"]
        Repo[("Your company's own git repo<br/>definitions/ · docs/ · notes/ · .agents/skills/")]
        Agent{{"Your AI tool<br/>scoped to one folder"}}
        Gate{"You review the diff<br/>Approve, Keep, or Discard"}
        Auto["Or, on Auto / ticked schedule:<br/>Alacrán commits clean diffs itself"]
    end

    Provider(("Your own AI provider account"))
    Services[("Google · GitHub · Notion · MCP")]

    App -->|"reads context, builds prompt"| Repo
    App -->|"spawns subprocess"| Agent
    Agent <-->|"your own API call"| Provider
    Agent -->|"proposes changes"| Gate
    Gate -->|"approved"| Repo
    Agent -.->|"only on Auto or ticked schedule"| Auto
    Auto -.-> Repo
    App -.->|"only when you connect them"| Services
```

- **Plain files in your own repos.** Alacrán stores only its registry, settings, chat transcripts, and waiting saves in `~/.alacran`. Delete the app and every company folder stays intact and readable.
- **Single-file-scoped commits.** Writes run `git add -- <file> && git commit -- <file>`, never a blanket `git commit` that could sweep up unrelated changes.
- **Dual-gate write security.** [`lib/path-guard.ts`](lib/path-guard.ts) (resolved-realpath containment inside the company root) and [`lib/resolve-known-skill.ts`](lib/resolve-known-skill.ts) (membership in known company skill paths) guard reads and writes; bundled pack skills remain read-only.
- **App-verified diffs and scoped runs.** Scoped jobs constrain `--allowedTools`, Alacrán computes diffs itself rather than letting headless jobs commit directly, and jobs carrying outside text always wait for human approval instead of auto-committing.

Read [`CHANGELOG.md`](CHANGELOG.md) for the slice-by-slice engineering history and [`AGENTS.md`](AGENTS.md) for standing rules.

## Privacy

There is no analytics, telemetry, or crash reporting anywhere in Alacrán. What leaves your machine:

1. **Your prompts** to whichever AI CLI you selected, carrying the chat's recent context and cited local files. Attended chats can use web search or MCP servers according to your own CLI settings.
2. **An anonymous daily version check** against the public releases page (disable with `ALACRAN_NO_UPDATE_CHECK=1`).
3. **Your files to your private GitHub repository**, only when you click Back up.
4. **Your voice (all offline on macOS):** Dictation uses Apple's on-device speech recognition (never Web Speech API); **Read this aloud** uses offline system voices only. On Linux or in a browser, dictation is omitted.
5. **Public GitHub skill imports (Advanced mode only):** Clicking **Show files** and **Install** anonymously fetches that public repo's listing and files from `api.github.com` and `raw.githubusercontent.com`.
6. **Connected tools you enable:** Remote MCP servers or optional Composio (using your own key stored locally at mode `0600`) send requests under your own accounts. See [SECURITY.md](SECURITY.md) for the full threat model.
7. **A web picture or video in a chat, only when you click it:** an answer that names one shows a button with the site's name (for example "Show picture from example.com"), and nothing is loaded from that site until you press it. Pictures from your own company folder show straight away and never leave your computer.

## Development

```bash
git clone https://github.com/kwakuoseikwakye/alacran.git
cd alacran
npm install
npm run dev          # http://localhost:3000
```

| Command | Purpose |
|---|---|
| `npm run dev` | Local Next.js dev server |
| `npm test` | Full Vitest suite (no network, no real subprocesses or clock) |
| `npm run lint` | ESLint |
| `npx tsc --noEmit` | TypeScript check |
| `npm run build` | Production build |
| `bash scripts/package-linux.sh` | Build `Alacran.deb` (Debian / Ubuntu) |

**Stack & layout:** Next.js 15 (App Router), React 19, TypeScript, Tailwind v4, Radix primitives, Vitest. Every OS/filesystem/clock call takes an injectable seam (`lib/*-impl.ts`) with thin `"use server"` wrappers alongside them so tests never hit the real world. Routes live in `app/`, components in `components/` (`components/ui/*` are untouched primitives), logic in `lib/`, starter packs in `templates/`, packaging scripts in `scripts/`, and static website files in `landing/`. Read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a PR.

## Status and honest caveats

- **macOS builds aren't notarized** — run `xattr -cr "/Applications/Alacran.app"` once after downloading; in-app updates aren't affected.
- **macOS and Debian/Ubuntu only** — no Windows build yet.
- **Auto commits directly** — switch a chat to **Ask** (or use `git revert`) if you want to inspect every job diff before it lands.
- **Schedules and routines need Alacrán running** — closing the desktop window stops the local server; missed daily jobs catch up on launch, while routines more than 3 hours late are skipped for that day (sidebar shows your pinned chats and the newest 8 others).
- **Tool and team limits** — remote (`https://`) MCP servers only in the UI; connected tools in chat and **Build with a team** currently require Claude Code; **Codex** supports Auto only in chat (and Codex/Antigravity rely on their own CLI sandboxes); GitHub skill imports support public repos only.
- **One-person MIT project** — actively used daily, no commercial support SLA.

## Source, licence and trademarks

Bug reports and PRs are welcome via [CONTRIBUTING.md](CONTRIBUTING.md); report security issues privately via [SECURITY.md](SECURITY.md). Alacrán is licensed under the [MIT licence](LICENSE) (company scaffold files use [`templates/company-starter/LICENSE.md`](templates/company-starter/LICENSE.md)). Brand icons come from [Simple Icons](https://simpleicons.org/) via [`scripts/generate-brand-icons.mjs`](scripts/generate-brand-icons.mjs); bundled assets and fonts are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

Third-party names and marks (Claude, Anthropic, Codex, OpenAI, Google, Antigravity, Kiro, Kimi, Notion, Beeper, GitHub, Figma, Canva, Vercel, etc.) belong to their respective owners and indicate compatibility only; Alacrán is independent and unaffiliated.
