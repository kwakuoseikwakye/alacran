<div align="center">

<img src="landing/logo.png" alt="Alacrán" width="110" />

# Alacrán

**Give your AI a memory of your business, on your own machine.**

Free and open source. No account, no cloud, no telemetry.

[![CI](https://github.com/kwakuoseikwakye/alacran/actions/workflows/ci.yml/badge.svg)](https://github.com/kwakuoseikwakye/alacran/actions/workflows/ci.yml)
[![Download](https://img.shields.io/github/v/release/kwakuoseikwakye/alacran-releases?label=download)](https://github.com/kwakuoseikwakye/alacran-releases/releases/latest)
[![Licence: MIT](https://img.shields.io/badge/licence-MIT-blue)](LICENSE)
![Platforms](https://img.shields.io/badge/macOS%20%C2%B7%20Linux-lightgrey)

[Install](#install-in-3-steps) | [Screenshots](#a-look-inside) | [Quick start](#quick-start) | [How it works](#how-it-works) | [Report a problem](CONTRIBUTING.md) | [Changelog](CHANGELOG.md)

<br />

<img src="landing/screens/home-1200.webp" alt="Alacrán's home screen: the company's chat, with an answer citing the files it used and a Save card waiting for Keep" width="880" />

<sub>Sample company, sample data.</sub>

</div>

---

## Install in 3 steps

**On a Mac** (about two minutes):

1. **Download the right file for your Mac.** Not sure which? Click the Apple menu, then **About This Mac**. If it says *Chip: Apple M1* (or M2, M3, M4), take Apple Silicon. If it says *Processor: Intel*, take Intel.

   | Your Mac | Download |
   |---|---|
   | Apple Silicon (M1 or newer) | [**Alacran-arm64.dmg**](https://github.com/kwakuoseikwakye/alacran-releases/releases/latest/download/Alacran-arm64.dmg) |
   | Intel | [**Alacran-x64.dmg**](https://github.com/kwakuoseikwakye/alacran-releases/releases/latest/download/Alacran-x64.dmg) |

2. **Open the `.dmg` and drag Alacrán into Applications.**
3. **Open Terminal, paste this once, press Return, then open Alacrán:**

   ```bash
   xattr -cr "/Applications/Alacran.app"
   ```

   Why: the app isn't notarized yet, so without this step macOS may say *"Alacrán is damaged and can't be opened."* It isn't damaged. This clears the flag your browser attached to the download. You only do it once. [More detail below](#install).

**On Debian or Ubuntu:**

```bash
curl -LO https://github.com/kwakuoseikwakye/alacran-releases/releases/latest/download/Alacran.deb
sudo apt install ./Alacran.deb
```

Then open **Alacrán** from your applications menu.

**First launch:** three short screens: check your AI tool (Claude Code is the default and installs from a button), name your company, then chat with its assistant. [Your first run](#your-first-run-and-bringing-things-in-from-your-mac) covers it and [Quick start](#quick-start) walks through it. Prefer to build it yourself? See [Development](#development).

## A look inside

Every screenshot is a made-up sample company, not real data.

<table>
  <tr>
    <td colspan="2"><img src="landing/screens/home-1200.webp" alt="Home: the company's chat, with an answer citing the files it used and a Save card waiting for Keep" /><br /><sub><b>Home.</b> Your company's chat. Ask about the business, or tell it something new and keep what matters with a Save card. Nothing is saved until you press Keep.</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="landing/screens/memory-1200.webp" alt="Brain: a map of what the AI knows about the company, from its facts, decisions, notes, past sessions and skills" /><br /><sub><b>Brain.</b> A map of what the AI knows: the company's facts, decisions, notes, past sessions and skills, and which of them it is unsure about.</sub></td>
    <td width="50%"><img src="landing/screens/preferences-1200.webp" alt="Preferences: the settings screen" /><br /><sub><b>Preferences.</b> Your settings, in plain language.</sub></td>
  </tr>
</table>

---

Every new AI chat starts as a total stranger. It doesn't know what your
business sells, who your customers are, or how you like things written, so
you end up retyping the same background paragraph before it can actually be
useful to you.

Alacrán fixes that. It's a small app that runs on your own computer. You
describe your business once, in plain language, and it writes that down as
real files in a folder **you** own. From then on, it hands those files to
your coding agent before every task, and shows you exactly what the agent
wants to change before anything gets saved.

There's no hosted service behind any of this. No account, no licence key, and
no server of ours your data could ever reach. It's a local Next.js server
that runs on `127.0.0.1`, wrapped in a native desktop window — no browser tab,
no address bar.

## What it actually does

- **Chat with your company's assistant on Home.** Each company has one
  assistant, and Home is its chats. It runs on the AI you pick for the
  company, knows every skill the company has, and always stops to ask before
  anything involving money, a promise, deleting something, publishing, or
  giving someone access. Conversations from before the update were carried
  over into it. Ask about the business and get a written answer from its own files, with a chip
  for each file it used that opens the file read-only. Tell it something new
  and it offers a **Save card**: what your company file says now, what it would
  say, and why. Nothing is written until you press **Keep** (or change the
  wording first), and each save is one commit to one file. A card stays where
  it was drafted, and anything else waiting for your OK sits in a tray at the
  top of the chat. What Alacrán knows, Records and Company profile open from
  the company switcher, or from the menu on the assistant's name above the
  chat. The chat runs on Claude Code, Codex or Google Antigravity (pick in
  the chat's header): you see the words as they happen and one
  line saying what it's doing, which opens to every step. By default it works
  like your Terminal (**Auto**): it gets on with the job, and each step is
  listed under the answer. When it edits a file itself, it still stops for
  **Allow** before it changes the files that configure your AI, anything
  outside the company's folder, or the company memory once it has read someone
  else's words. Its commands (including ones that delete, move or write files),
  web fetches and your own connected tools are Claude Code's call, the same as
  in your Terminal, except that a command that names the files that configure
  your AI still stops for **Allow**. A command that names your keys or other
  people's messages is refused. Both checks read the command's text, so treat
  them as a safety net, not a guarantee. Switch the message box to **Ask**
  to approve every edit and command.
  The paperclip attaches a picture, a PDF or a text file to your message for
  the assistant to look at. Leave the chat and come back, and the answer is still going.
  Routines and messages sent later run while you're away, so they never change
  anything. If your AI's allowance runs out, the chat can send your message for
  you when it resets. The picker at the top of the chat chooses the model and
  how hard it thinks, for this chat or as the company's default. Where it ran a step in the
  middle of an answer, the answer is split into cards; point at one to react,
  reply, pin, copy, read it aloud, see its raw markdown, or fork a new chat
  from it. Point at an
  answer to copy it or see which AI wrote it. The picker also shows how
  much of its usage limits you've used, read only from what Claude Code itself
  printed during your last chat answer, so nothing extra is sent anywhere.
  Chats come back as you left them after you quit and reopen Alacrán: it opens
  on the chat you had open, with anything you had typed but not sent still in
  the box. An answer cut off by the quit keeps the words already written,
  marked Stopped, with **Try again** beside it, and a long chat offers **Show
  earlier messages** at the top. Under the message box, **Summarize earlier
  messages** has your AI write a short summary of the conversation so far; the
  messages stay on screen, a note marks the spot (open it to read the
  summary), and from then on the assistant works from the summary plus what
  came after. **Clear chat** asks first, then moves that chat to Alacrán's own
  trash (in its data folder, so it can be recovered by hand) and opens a new
  one; your company's files and anything you already kept or approved are not
  changed. In the sidebar, each chat's **⋯** menu (or a
  right-click) offers **Archive**, which tucks the chat under **Archived**
  until you bring it back or write in it, and **Delete…**, the same move to
  the trash after you confirm. **Search chats** finds a chat by its title or
  anything said in it, archived chats included.
- **Create a company.** One folder holding everything an AI should know
  about a business. By default it starts with company memory, scaffolded from
  one of 7 starter packs (General, Software engineering, Sales, Marketing,
  Customer support, HR & People, Leadership). With **Advanced mode** on you can
  choose **Start empty** instead: a private git folder with nothing else in it.
  A company with no company memory yet (one that started empty, or an existing
  folder added as it is) offers **Add company memory** in its chat, which adds
  only what's missing and never changes a file you already have.
- **Guided setup.** A plain-language wizard asks about the business domain,
  the stakeholders, how value flows, and where the bottleneck is, then
  writes a structured ontology file for you. On the last step, click "Let
  Alacrán write it up" and your AI drafts it; the draft waits for your OK at the top of the chat, or
  "Save my answers as they are" to keep your own words with no AI at all.
- **A "Get Started" button for when you don't know where to start.** Your
  AI reads whatever skills and context you've actually built for this
  company and introduces itself: what it can do here, and what you might
  want to try first. It remembers what it already told you, too, so it
  only re-reads everything if something has genuinely changed since last
  time, not on every single click.
- **Run jobs.** Three you pick and run: `digest` (what happened this week,
  from your own notes), `decision` (write down an RFC) and `retro` (a KPT
  retrospective). Each spawns a headless agent scoped to a single output
  directory and shows you the diff before anything is committed — or, when
  the company's chat is on **Auto**, saves it by itself once the job has
  finished, unless it needs a look (see below). More commands
  sit beside them: `refresh` (keeps the ontology true),
  `check-messages` (writes down what your chats said in the last 24 hours),
  `check-inbox` (writes down the unread mail waiting in your connected Google
  account), `handoff` (updates HANDOFF.md for whoever opens the folder next),
  `session-note` (writes up a finished AI conversation when you ask it to), and `orientation` and
  `define-company`, which back Get Started and the setup wizard. The company
  template still ships `check-notion`, `triage-email` and `triage-issue` as
  real commands you can run in a terminal — they're just not one-click jobs in
  the app any more.
- **Keep your company info true.** `refresh` reads what's changed since the
  ontology was last written — the notes, decisions and retros you've added,
  plus your Notion if you've connected it — and proposes edits to only the
  lines the evidence actually contradicts, marking anything it isn't sure
  about with an inline `# unconfirmed:` note. Finding nothing to change is a
  normal outcome, and it says so rather than inventing an edit.
- **Let it run while you're not there.** Any job that doesn't need you to
  type something first — `digest`, `refresh`, `check-inbox`, `handoff`, `orientation` — can be set to
  run once a day at a time you pick. When the company's chat is on **Auto**
  (the default), the result saves itself once the job has finished, the same
  way a job you ran does. On **Ask** it waits for you as a diff, with a count on
  the sidebar so you know something's there; tick **"commit the result for me,
  without asking"** on a schedule and that one lands as a real commit anyway.
  Either way a result that needs a look waits in the "Waiting for your OK" tray
  with the reason: one that changed files outside its own folder, changed
  something people own or the company facts, or came from a job that reads text
  written by people outside your company — today that's `refresh`,
  `learn-preferences`, `check-messages` and `check-inbox`, which always wait for
  you. On Auto, `digest` waits too, because it reads all your notes, including
  the messages and emails other people wrote. A session note or task you save
  from the Terminal still saves itself on Auto, even if the AI searched your
  chats or the web first; that is accepted for now. Turn on **Advanced mode** in Settings to see the schedule controls.
- **Your company's skills, beside the chat.** Choose **Skills** under the
  message box (or in the company menu, in both modes) to see every skill in
  the company's `.agents/skills`. Open one to read, edit, rename, move or
  delete its files; each change is a commit in that company's own repo,
  scoped to what it touched, with every AI's copy brought up to date. Make a
  **New skill** from a name and one sentence, take **Make my own copy** of a
  skill Alacrán ships (those stay read-only, because Alacrán keeps them up to
  date), or **Add a skill** from Alacrán's packs or your library — never over
  one you already have. Regrouping skills changes only this computer's view.
  **Make a skill from this chat**, under the message box, asks your assistant to
  write up what you worked out together as a skill: you see every file in full,
  nothing is written until you press Approve, and the draft says so if the chat
  held text from outside your company. In **Advanced mode**, **Add a skill**
  also takes the address of one skill's folder on github.com: nothing is read
  from GitHub until you press **Show files**, every file is then listed with
  anything that is code, can run or isn't text marked and any setting that
  lets an AI do more named, and nothing is added until you press **Install**.
  A skill that hides text, holds something that looks like a key, links
  outside itself, or shares a name with one you have is refused, with the
  reason.
- **Connect your tools.** Detect-and-guide setup for Claude Code, Google
  (Gmail and Calendar, more than one account if you need it), GitHub, and
  Notion. Alacrán never
  holds a credential of its own; it just checks whether *your* CLI or
  account is already signed in.
- **Connected tools.** One page, grouped: your AI agents first, then
  Composio, then every other tool by what it's for, each with a one-line
  description. Point a company at Canva, Figma, Lovable, Docusign,
  Vercel or freee (accounting/HR) — no CLI to install, no key to paste.
  Alacrán writes the company's own `.mcp.json`; you approve and sign in once
  inside a real session, and the token stays in Claude Code's own store.
  Then, on the company's **Company profile › Tools**, choose which tools its
  assistant may use.
  A granted tool can be **read from in chat** (today only Figma has tools
  Alacrán knows are read-only). Anything that would change something — post a
  comment, send, create — is **drafted as a card in the chat** with the exact
  arguments, and runs once, only when you press Approve. The scoped jobs
  above keep their own fixed narrow permissions and never see these tools.
- **Composio (optional).** Switch it on in Connected tools with your own
  Composio key to reach many more apps. It is off by default and sends
  nothing until you turn it on; the key stays on your computer and is never
  given to the AI.
- **Bring your own AI.** Claude Code, Kiro, Kimi Code, Codex CLI and Google
  Antigravity are registered, each on your own account and your own billing.
  Onboarding sets up Claude Code, which is the default. The chat runs on
  Claude Code, Codex or Google Antigravity (Codex needs its ACP adapter:
  `npm install -g @agentclientprotocol/codex-acp`); Kiro and Kimi Code work
  in the Terminal.
  Whichever one runs a job, what it proposes comes back to you as a diff
  before anything is saved, or saves itself on **Auto** unless it needs a look.
- **Routines.** On the company's **Company profile › Routines**, give the
  assistant a message to answer at a set time on the days you pick (up to 5
  per company), or press **Run now**. The answer arrives as a new chat named
  after the routine, with a dot on the chat until you open it, and the
  routine's row says how its last run went. A routine only answers: it never writes, sends
  or commits anything, and facts it finds come back as Save cards like any
  chat. The routine itself is saved in the company folder, so it travels with
  the company, but it is **paused until you switch it on, on each computer**
  (a company you restore, clone or create from a template arrives with its
  routines paused). Each run uses the company's AI and counts toward your plan's
  usage. Switching one on after today's time has passed starts it tomorrow.
- **Preferences.** One page in four groups: **You** (profile and language,
  voice), **AI** (each AI agent's real state with install and
  sign-in buttons, your skills library, a link to connected tools), **Your
  data** (where Alacrán keeps things, your companies with Open and Remove from
  Alacrán, and backup to GitHub per company) and **App** (updates, help and
  about, advanced).

## Install

### Download a build

| Platform | File | |
|---|---|---|
| macOS (Apple Silicon / Intel) | Choose the matching `.dmg` | [Download](https://github.com/kwakuoseikwakye/alacran-releases/releases/latest) |
| Debian / Ubuntu | `Alacran.deb` | [Download](https://github.com/kwakuoseikwakye/alacran-releases/releases/latest/download/Alacran.deb) |

**macOS.** Open the `.dmg` and drag Alacrán to Applications. Then, before
the first launch, run this once in Terminal:

```bash
xattr -cr "/Applications/Alacran.app"
```

The build is ad-hoc signed but **not notarized**, since that requires a
paid Apple Developer account. Without the command above, macOS quarantines
the download and refuses to open it, often with the misleading message
*"Alacrán is damaged and can't be opened."* The app isn't damaged; it just
isn't signed by a registered developer. `xattr -cr` simply clears the
quarantine flag macOS attaches to anything downloaded from the internet.
Right-click then **Open** is not enough on its own for an ad-hoc-signed app
on current macOS.

You only need to do this **once**, for this first install from the download.
Later updates go through the app's own **Update & Restart** button, which
downloads the new build itself — and a file the app downloads is never
quarantined, so no `xattr` step is needed again.

*A signed and notarized pipeline would be a welcome contribution. It needs
a certificate, not code. See the [issue tracker](https://github.com/kwakuoseikwakye/alacran/issues) if you'd like to help.*

**Linux.**

```bash
sudo apt install ./Alacran.deb
# or: sudo dpkg -i Alacran.deb && sudo apt -f install
```

Then launch Alacrán from your applications menu.

Both builds bundle a standalone Next.js server. They start it locally and
show it in a native window — a real Cocoa window on macOS, a GTK/WebKit one on
Linux. Nothing opens in your browser except links that genuinely point at the
web, which are handed to your normal browser on purpose.

### Or build from source

See [Development](#development) below.

## Updating

Alacrán checks for a new release once a day and shows a banner when one's
available.

- **Linux**: click **Update & Restart** in the banner. It downloads the new
  `.deb`, installs it through a native `pkexec` password prompt (the same
  kind of prompt GNOME Software already uses), and restarts the app for
  you. If `pkexec` isn't installed, it shows you the exact
  `sudo apt install` command to run instead.
- **macOS**: click **Update & Restart** in the banner. It downloads the new
  build, swaps the installed app for it, and reopens it — no password
  prompt, and no `xattr -cr` needed. That last part surprises people, so:
  the quarantine flag that makes `xattr -cr` necessary is attached by your
  *browser*, not by the file's origin. An update the app downloads itself is
  never quarantined, so there's nothing to clear.

Set `ALACRAN_NO_UPDATE_CHECK=1` if you'd rather turn the check off entirely.

## Uninstalling

- **Linux**: `sudo apt remove alacran` keeps your data.
  `sudo apt purge alacran` also removes Alacrán's own registry, settings,
  chat conversations and waiting saves from `~/.alacran`, but **keeps your
  companies** in `~/.alacran/companies` and says so. Delete that folder
  yourself if you want them gone. Companies you registered from elsewhere are
  never touched.
- **macOS**: run `bash scripts/uninstall-macos.sh` from a checkout. It removes
  the app and everything in `~/.alacran` except `~/.alacran/companies`, which
  holds your companies and is kept. By hand: drag `/Applications/Alacran.app`
  to the Trash and delete what you want from `~/.alacran`, leaving `companies`
  unless you mean to delete your companies too. (Older versions kept this data in
  `~/Library/Application Support/Alacrán`; it is copied to `~/.alacran` once
  on first launch and the old folder is left in place, so delete it too if
  you want no trace.)
  On first launch, companies registered from directly inside `~/Alacran/`
  are moved to `~/.alacran/companies`; one that is unsafe to move (it has git
  worktrees, a run in progress, or is on another disk) stays where it is.

## Prerequisites

Alacrán drives command-line tools that you install and authenticate
yourself. It never stores an API key, and it never proxies a request to a
model provider on your behalf.

**Required**

- **[Node.js](https://nodejs.org/).** The Mac app bundles its own, so there is
  nothing to install. On Linux the `.deb` pulls in `nodejs` (18 or newer)
  through `apt`. Building from source needs Node 20 or newer; check with
  `node -v`.
- **Git.** Every company is a git repository, and every write goes through
  a real commit. Check with `git --version`.
- **One AI tool.** Onboarding installs
  [Claude Code](https://docs.claude.com/en/docs/claude-code/overview) from a
  button (or `npm install -g @anthropic-ai/claude-code` if you prefer), and it
  needs a paid Claude plan to sign in with. Kiro, Kimi Code, Codex CLI and
  Google Antigravity work in the Terminal too if you already have one.

  You authenticate it yourself, with your own account. Alacrán just checks
  whether the binary exists and tells you plainly if it doesn't.

**Optional**

- **[`gog`](https://gogcli.sh)** (`brew install gogcli`), a Google API CLI.
  No app job calls it since v99, but it's what `check-inbox` and
  `triage-email` use when you run them yourself in a terminal. Alacrán detects
  it and walks you through installing it if it's missing.
- **[GitHub CLI](https://cli.github.com/) (`gh`)**, needed only for the
  optional "back up this company to a private repo" flow.

**Not required:** an Alacrán account, a licence key, or a network
connection for anything other than the AI calls themselves and a
once-a-day version check you can turn off.

## Quick start

1. **Check your AI tool.** A fresh install opens on a welcome screen that
   checks which AI tools you have and whether you are signed in, and installs
   Claude Code from a button if you need it.
2. **Name your company.** Give it a name and a kind of business, which picks
   the starter skills. Already have a company folder or a GitHub backup? Use
   that instead.
3. **Chat.** Your company's assistant opens by asking what you sell and who
   to. Nothing is saved until you press **Keep**. See
   [Your first run](#your-first-run-and-bringing-things-in-from-your-mac).
4. **Not sure what's next? Click Get Started.** Your AI reads what's
   actually been set up for this company and tells you, in plain language,
   what it can help with.
5. **Look at your skills.** Choose **Skills** under the message box. Your
   company's skills open beside the chat, which stays where it was; open one
   to read or change its files. Every change you save is a commit in your
   company's own history.

A longer, step-by-step walkthrough (including what to do when macOS blocks
the first launch) lives in
[`landing/how-to-use/`](landing/how-to-use/index.html), which also happens
to be the source for the site's How-to-use page.

## Your first run, and bringing things in from your Mac

A new install opens a short first run, two screens, and then your first chat:

1. **Welcome.** Alacrán checks which AI tools you already have and whether you
   are signed in. "Skip for now" lets you look around without an AI.
2. **Your company.** Its name and what kind of business it is (that picks the
   starter skills). Already have a company folder, or a backup on GitHub? Use
   those instead.
3. **Chat.** The company's assistant opens by asking what you sell and who to.
   Nothing is saved until you press **Keep**.

**Bringing in skills and tools from this Mac** (offered on screen 1 and under
**Add a skill** in Skills). Alacrán looks in the places other AI apps
keep skills (Claude, Codex, Kiro, Kimi, Antigravity and the shared agents folder) and the
places they keep tool connections, and shows you what it found. You choose.

- Your originals are never changed. Alacrán only reads them, and imported
  skills are copies kept in Alacrán's own library.
- Shortcuts (symlinks) inside those folders are never followed.
- Anything that looks like a password or key is blocked, with the reason shown.
- Tool connections come in as the plain web address only. Keys are never
  copied: you add them yourself in **Connected tools**.
- Programs that run on your computer (rather than at a web address) are listed
  but not supported yet.

**Skills.** Your assistant knows every skill in the company's `.agents/skills`
folder, where every AI finds it; there is no switch per skill. Skills you bring
in from this Mac go into Alacrán's own library first. **Add a skill** in Skills
copies one from the library, or from one of Alacrán's packs, into the company,
and never overwrites a skill of the same name. **Make a skill from this chat**
drafts one from the conversation. The draft waits in the chat with every file
shown in full and is kept only in Alacrán's own data until you press Approve;
Alacrán, not the AI, writes the skill's name and description, and Not now
leaves the company exactly as it was. In **Advanced mode** a skill can also come
from a public repository on github.com, and only there: paste the address of
one skill's folder and press **Show files**, which is the first moment anything
is read from GitHub. You see every file it would add, with code, files that can
run and files that aren't text marked, and the names of any settings in its
`SKILL.md` that let an AI do more (such as `allowed-tools` or `hooks`). Nothing
is written until **Install**, which reads exactly the same commit again and
checks every file against what was listed. Scripts are flagged, not removed:
the skill is installed as published. A skill that hides text, looks like it
holds a password or key, contains a link or another repository, holds a skill
inside itself, or shares a name with one you have is refused, with the reason.

## How it works

```mermaid
flowchart TD
    You(["You, in the Alacrán window"]) -->|"open a page, click Run"| App
    Clock(["A daily schedule you set<br/>(while Alacrán is running)"]) -->|"starts the same job, unattended"| App

    subgraph Machine["Your machine, and only your machine"]
        direction TB
        App["Alacrán<br/>local Next.js server on 127.0.0.1"]
        Repo[("Your company's own git repo<br/>definitions/ · docs/ · notes/ · .claude/")]
        Agent{{"Your AI tool<br/>scoped to one folder"}}
        Gate{"You review the diff<br/>approve it, or reject and nothing changes"}
        Auto["Or, on Auto or a schedule that asked for it:<br/>Alacrán commits the diff itself"]
    end

    Provider(("Your own AI provider account"))
    Google[("Google Workspace")]
    GitHubSvc[("GitHub")]
    Notion[("Notion")]

    App -->|"reads the repo, builds one prompt"| Repo
    App -->|"spawns, scoped to one folder"| Agent
    Agent <-->|"your own API call"| Provider
    Agent -->|"proposes a change"| Gate
    Gate -->|"approved"| Repo
    Agent -.->|"only on Auto or if you ticked auto-commit"| Auto
    Auto -.-> Repo

    App -.->|"only if you connect it"| Google
    App -.->|"only if you connect it"| GitHubSvc
    App -.->|"only if you connect it"| Notion
```

Solid arrows are what happens on every single run, whether you started it or a
schedule did. Dotted arrows only happen if you turned that particular thing on
— a service you connected, or Auto (the default) or a schedule you told to
commit for itself. Nothing reaches Google, GitHub, or Notion unless you told it
to, and nothing is committed without you on Ask. Walked through in words:

1. You click something in the app window. Alacrán, a plain local web server
   behind that window, handles the click. (Or nobody clicks anything: a schedule you set earlier
   comes due and starts the exact same job, through the exact same code.)
2. It reads whatever's relevant out of the company's own repo (its
   ontology, its skills, its notes) and turns that, plus what you typed,
   into a single prompt.
3. It spawns the company's AI tool (Claude Code unless you switched it) as a
   real subprocess, scoped to write inside one directory and nowhere else.
4. That subprocess makes its own API call to whichever provider you've
   authenticated (your account, your billing, never Alacrán's).
5. Whatever the agent proposes comes back to you as a diff, not a fait
   accompli. Approve it and it becomes a real git commit. Reject it and
   nothing on disk ever changes. If you weren't at the machine — because it
   ran at 07:00 and you got up at 09:00 — the diff simply waits, and the
   sidebar carries a count until you've dealt with it. The exception is a
   company whose chat is on **Auto** (the default), or a schedule you told to
   commit for itself: Alacrán still computes the diff and still makes the
   commit, it just doesn't wait for you to read it first — unless the job
   changed files outside its own folder, changed something people own or the
   company facts, or read text written by people outside the company, in which
   case it waits for you with the reason.

A few design decisions worth knowing, because they constrain everything
else:

- **Your data is plain files in your own git repos.** Alacrán stores only
  its own registry and settings, each company's chat conversation, and any
  saves waiting for your Keep (`~/.alacran` on
  macOS and Linux), never inside a company folder. Delete
  the app and every company you made is still sitting there, readable
  without it.
- **Every write is a single-file-scoped commit.** `git add -- <file> && git
  commit -- <file>`, never a bare `git commit` that could sweep up
  unrelated changes in your repo.
- **Two independent gates on every write path:** containment
  (`lib/path-guard.ts`, the resolved real path has to be inside a known
  company's root) and membership (`lib/resolve-known-skill.ts`, it has to
  correspond to an actual known skill file — or, for a write, be any file
  inside one of the company's own skills in `.agents/skills`). Both, always,
  on every read and every write. Skills Alacrán ships stay read-only.
- **Spawned agents are scoped, not trusted.** Each command's session gets
  `--allowedTools Read,Grep,Glob,Edit(<one directory>)`, plus
  narrowly-pattern-matched `Bash(...)` access only where a command
  genuinely needs a CLI. Blanket `Write` and `--permission-mode
  acceptEdits` are deliberately never used; see
  [v8 in the changelog](CHANGELOG.md) for the live test that proved why.
- **The app detects what changed; the agent never commits.** Alacrán diffs
  the result itself and shows it to you. On Ask, approval is a human step by
  construction; on Auto, Alacrán makes the commit itself, through the same
  checks Approve uses.
- **A scheduled run is the same run, minus the click.** Scheduling adds one
  timer and changes nothing else: same prompt, same tool allowlist, same
  per-company lock, same diff.
- **Auto-commit follows the chat's level.** At Auto (the default) every
  finished job's diff is committed by itself; at Ask only a schedule you ticked
  is. Even then, the agent still doesn't commit: Alacrán diffs the result itself and
  makes the same single-file-scoped commit it would make if you'd clicked
  approve, through the same containment checks. The only thing that changes
  is whether a person read the diff first. It cannot be turned on at all for
  a job whose prompt carries text written by someone outside the company —
  that's the one case where "nobody looked at it" is the entire risk, so it's
  refused in code rather than left to a checkbox.

For the reasoning behind each of these, [`CHANGELOG.md`](CHANGELOG.md) has
a detailed, dated writeup of every feature that shipped, including the
ones that were investigated and deliberately never built, plus the
security bugs found during live testing. [`AGENTS.md`](AGENTS.md) carries the
standing conventions for contributors and AI coding agents.

## Development

```bash
git clone https://github.com/kwakuoseikwakye/alacran.git
cd alacran
npm install
npm run dev          # http://localhost:3000
```

| Command | What it does |
|---|---|
| `npm run dev` | Dev server with Fast Refresh |
| `npm test` | Full vitest suite (no network, no real subprocesses) |
| `npm run lint` | ESLint |
| `npx tsc --noEmit` | Type check |
| `npm run build` | Production build |
| `bash scripts/package-linux.sh` | Build `Alacran.deb` (Debian/Ubuntu) |

The macOS desktop shell (an Electron wrapper around this same app) is built
and released separately; its source is not part of this repository. The
prebuilt `.dmg` files are on the
[releases page](https://github.com/kwakuoseikwakye/alacran-releases/releases/latest).

**Tech:** Next.js 15 (App Router), React 19, TypeScript, Tailwind v4,
Radix primitives, vitest.

**Testing philosophy.** Every function that shells out or touches the
filesystem takes an injectable `ExecFn`/`SpawnFn` with a real default, so
the suite never spawns a real process, never hits the network, and never
reads the real clock. If you add a new one, follow the same pattern:
a test that needs the real world is a test that will be flaky for
everyone else, sooner or later.

**Layout:**

```
app/          Next.js routes (/, /c/<company>/…, /connect, /settings)
components/   React components; components/ui/* are shadcn-style primitives
lib/          All logic. *-impl.ts holds the injectable seam, the sibling
              file is the thin "use server" Server Action wrapper.
templates/    The company starter template + 7 starter packs (plain files)
scripts/      Packaging and asset-generation scripts
landing/      The static marketing site (plain HTML/CSS, no build step)
docs/         Design specs and implementation plans, one per slice
```

See [CONTRIBUTING.md](CONTRIBUTING.md) before opening a PR, particularly
the conventions around `components/ui/*` (don't edit them directly) and
design tokens.

## Privacy

There is no analytics, no telemetry, and no crash reporting anywhere in
this app. Not disabled by default; simply not present. Here's the complete
list of what actually leaves your machine:

1. **Your prompts**, to whichever AI a company is pointed at, whenever you
   press Run or send a chat message. Each chat message also carries that
   company's recent conversation and what the app read from its files for
   the answer. That's just the agent CLI doing its job. In a chat the AI can
   also search the web, open pages and use the MCP servers you added to Claude
   Code, as it can in your terminal; each asks first unless your Claude Code
   settings allow it.
2. **A version number check** against the public releases page, at most
   once a day, so the app can tell you when an update exists. An anonymous
   read of a public URL, and you can dismiss or disable it.
3. **Your files to your own private GitHub repo**, only if you press
   Back up.
4. **Your voice.**
   - **Dictation** (the microphone button in a chat or the Brain) works in the
     Mac app only and happens **on your Mac**, through Apple's on-device speech
     recognition. No audio leaves the computer. If your Mac can't recognise
     your language on-device yet, the button names the language and tells you
     to add it in System Settings › Keyboard › Dictation — it never falls back
     to sending audio to Apple's servers. In a browser or on Linux there is no
     microphone button.
   - **Reading a reply aloud** happens only when you press Read this aloud on
     it, in **this Mac's own voice, free and offline**; voices the browser
     marks as network voices are never used. Nothing is sent to a voice
     service.

   Typing instead sends no audio at all.
5. **A skill you choose to import from GitHub** (Advanced mode). When you
   press Show files, Alacrán reads that public repository from api.github.com
   and raw.githubusercontent.com: the commit, the file list and the files.
   Install reads them again. It sends no account, key or anything about you;
   GitHub sees the repository you asked for and your IP address, as with the
   version check.
6. **Connected tools you switch on.** A tool you connect (an MCP server, or
   Composio with your own key) is reached by your AI, or by Alacrán reading
   on its behalf, under your own account. Composio passes those apps' data
   through Composio; see [SECURITY.md](SECURITY.md).

That's the whole list. The source is right here, so verify it yourself
rather than taking our word for it.

## Building with a team

In a company's chat, **Build with a team** (beside Skills in the message box)
turns a request into a checklist. You edit the checklist and press start. Then
a builder makes the changes and a checker looks at them against each line,
taking turns for up to three rounds until every line is met; **Two more
rounds** adds two. It works in Claude Code only today, and only for a company
whose folder is its own git repository.

When it finishes, a card shows what changed. **Approve** saves it as one
commit; **Undo** puts the files back, and leaves alone any you changed
yourself since. Nothing is saved without your Approve, except a clean run at
**Auto**, and a run where the team ran a command (for example the checker
running your checks) is not a clean run, so most runs end at Approve. A run
that changed company facts or records, touched a file you had unsaved changes
in, or changed a file the builder didn't change itself also waits for you, and
if a file changes after the team finishes, Approve asks you to look again.

The planner and checker can't change files. The builder changes files inside
the company without asking, except your AI's settings, anything outside the
company, and the company memory at Ask, which each ask first. Commands the
team runs at **Auto** follow Claude Code's own judgement, as they do in the
chat. The team is told to stop at the same five kinds of step the chat does
(money, promises, deleting, publishing, access); when it does, it pauses the
run with a card, and if you approve, the step itself is left for you to take.
It stops if the builder brings in text from outside the company, such as a web
page or a connected tool's answer. While a team works in a company, that
company's chats wait for it. If Alacrán quits mid-run, the card says it
stopped and Undo still works.

## Status and honest caveats

Alacrán is genuinely used every day by its author, but it's still a young
project maintained by one person. Here are the rough edges, stated
plainly:

- **macOS builds aren't notarized.** You need to run `xattr -cr` on the
  installed app before the first launch. Only that first one — in-app
  updates aren't affected. See [Install](#install).
- **Windows isn't built.** Only macOS and Debian/Ubuntu for now.
- **Auto-commit means what it says.** On Auto (the default), or with a
  schedule's box ticked, a job writes to your repo with nobody watching. Every
  write is still confined to that command's own output folder and still lands
  as its own single-file commit, so `git log` and `git revert` are the undo —
  but if you want a human read before anything is written, switch the chat to
  **Ask**.
- **Scheduled runs need Alacrán to be running.** The timer lives in the
  app's own local server, and that server's lifetime is now the window's:
  closing the window quits Alacrán and stops the schedule, the same as any
  other desktop app. (Before the native window this was the one thing you
  could close and keep running — a closed browser tab left the server up.
  Minimise the window instead if you want a schedule to keep firing.) A run that was missed fires when the app next
  starts, rather than being skipped for the day. Once a day at a set time is
  all it does; there's no cron expression and no sub-daily interval.
- **Routines need Alacrán to be running, and a missed one is not caught up.**
  A routine more than 3 hours late (the app was closed) is marked missed for
  the day instead of running late. Routines run one at a time, so **Run now**
  is refused while another routine is running. The sidebar only lists the
  newest 8 chats, and a routine that finishes while its chat is open stays
  marked unread until you open the chat again.
- **GitHub import reads public repositories only, one skill folder at a time.**
  A branch whose name contains `/` needs the address of a commit instead, very
  large repositories are refused, and GitHub allows about 60 reads an hour
  without an account (each import uses up to three, shared with the version
  check). An address that names a commit by its id says so in the preview,
  because GitHub shows commits from anyone's copy of a repository under that
  repository's name.
- **MCP tools are remote-only.** Only remote (`https://`) servers can be
  added from the app — a local, command-launched server is still
  `claude mcp add` in a terminal.
- **Tools in chat work only when the company's AI is Claude Code.** An
  assistant on another AI can't use connected tools in chat. Custom tools you add yourself can't read in chat
  at all (Alacrán can't know they're safe to read); they can only be drafted
  for your approval. Canva, Lovable, Docusign, Vercel and freee can't read in
  chat yet either.
- **Composio sends those apps' data through Composio**, under your own
  account and key, once you switch it on. Alacrán has no account with them.
- **`refresh` proposes; it can't verify.** It reads your repo (and Notion, if
  connected) and edits only what it found evidence for, marking anything
  uncertain inline. It cannot check any of that against reality — the diff is
  there because a human still has to.
- **No support SLA.** Reports are read and genuinely welcome, but this is a
  one-person project. If you need it to work a particular way on a particular
  timeline, there is no way to buy that, but the source is MIT-licensed, so you
  are free to change it yourself.

## Reporting a problem

Bug reports and feature requests are welcome. Start with
[CONTRIBUTING.md](CONTRIBUTING.md); security issues should go to
[SECURITY.md](SECURITY.md) instead.

## Source and licence

Alacrán is open source under the [MIT licence](LICENSE). The source lives at
[github.com/kwakuoseikwakye/alacran](https://github.com/kwakuoseikwakye/alacran),
and prebuilt downloads are published at
[github.com/kwakuoseikwakye/alacran-releases](https://github.com/kwakuoseikwakye/alacran-releases/releases/latest).
Contributions are welcome; start with [CONTRIBUTING.md](CONTRIBUTING.md).

The scaffolding Alacrán copies into each company you create is licensed
separately under MIT — see `templates/company-starter/LICENSE.md`. That is
content you receive and own, not this app's source.

Brand icons are official [Simple Icons](https://simpleicons.org/) (CC0),
extracted by `scripts/generate-brand-icons.mjs`. Never hand-drawn.
Bundled fonts, 3D models and vendored skill packs, with their licences, are
listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Trademarks

Claude, Anthropic, Notion, Beeper, Kiro, Kimi, Codex, OpenAI, Google,
Antigravity, GitHub, Slack, Telegram, Canva, Figma and every other third-party
name, product or logo mentioned in this repository or in the app belong to
their respective owners. They are used only to say which tools Alacrán can
work with. Alacrán is an independent project and is not affiliated with,
endorsed by or sponsored by any of them.
