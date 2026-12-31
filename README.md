<div align="center">

<img src="landing/logo.png" alt="Alacrán" width="110" />

# Alacrán

**Give your AI a memory of your business, on your own machine.**

Free and open source. No account, no cloud, no telemetry.

[![CI](https://github.com/kwakuoseikwakye/alacran/actions/workflows/ci.yml/badge.svg)](https://github.com/kwakuoseikwakye/alacran/actions/workflows/ci.yml)
[![Download](https://img.shields.io/github/v/release/kwakuoseikwakye/alacran-releases?label=download)](https://github.com/kwakuoseikwakye/alacran-releases/releases/latest)
[![Licence: MIT](https://img.shields.io/badge/licence-MIT-blue)](LICENSE)
![Platforms](https://img.shields.io/badge/macOS%20%C2%B7%20Linux-lightgrey)

[Website](https://www.alacran.app) | [Install](#install) | [Quick start](#quick-start) | [What's in the app](#whats-in-the-app) | [Which AI can do what](#which-ai-can-do-what) | [Privacy](#privacy) | [Known limits](#known-limits) | [Documentation](#documentation)

<br />

<img src="docs/readme/home-1200.webp" alt="Alacrán's home screen: the company chat, with an answer citing the files it read and a Save card waiting for Keep, Change, or Discard" width="880" />

<sub>Sample company, sample data. From an earlier version: the AI picker has since moved into the message box, Connected tools in the sidebar is now Apps, and chats now start at Full access.</sub>

</div>

---

Every new AI chat starts as a stranger, so you explain your business again before it can help.

- **What it is:** a desktop app where you chat with your own AI about your business, and it remembers. What it learns is kept as plain files in a folder you own.
- **Who it's for:** founders and business owners who run the daily work themselves. No coding needed.
- **Cost:** the app is free. You use your own AI account (Claude, for example), and that company may charge you.
- **Runs on:** Macs (Apple Silicon and Intel) and Debian or Ubuntu Linux. There is no Windows version.

## Install

**Mac.** Open the Apple menu › **About This Mac** to see which chip you have, then download:

| Your Mac | Download |
|---|---|
| Apple Silicon (M1 or newer) | [**Alacran-arm64.dmg**](https://github.com/kwakuoseikwakye/alacran-releases/releases/latest/download/Alacran-arm64.dmg) |
| Intel | [**Alacran-x64.dmg**](https://github.com/kwakuoseikwakye/alacran-releases/releases/latest/download/Alacran-x64.dmg) |

Drag **Alacran** into Applications. Before you open it, paste this into the Terminal app and press Return:

```bash
xattr -cr "/Applications/Alacran.app"
```

You need this once, because the Mac app isn't notarized (checked) by Apple yet. Without it, your Mac may say the app is damaged. Updates installed from inside the app don't need it.

**Debian or Ubuntu:**

```bash
curl -LO https://github.com/kwakuoseikwakye/alacran-releases/releases/latest/download/Alacran.deb
sudo apt install ./Alacran.deb
```

Then open **Alacrán** from your applications menu.

**Windows:** There is no Windows build.

- **Updating:** Alacrán looks for a new version once a day and offers **Update and restart**. Set `ALACRAN_NO_UPDATE_CHECK=1` to turn the check off.
- **Before uninstalling:** if you signed in to Outlook, press **Sign out of Outlook** on the Apps page. That sign-in is kept outside `~/.alacran`, so uninstalling leaves it on disk.
- **Before uninstalling, too:** if a chat has its own copy of the files with changes you want, press **Keep** in it. Those copies are in Alacrán's own data and go with it. If you switched on scripts, switch them off, which removes the `alacran-chat` command.
- **Uninstalling on a Mac:** move `/Applications/Alacran.app` to the Trash, then delete what you don't want from `~/.alacran`. Your companies are in `~/.alacran/companies`, so keep that folder if you want them. From a copy of this repo, `bash scripts/uninstall-macos.sh` does it for you.
- **Uninstalling on Linux:** `sudo apt remove alacran` keeps your data. `sudo apt purge alacran` also removes the app's own data in `~/.alacran`, but keeps `~/.alacran/companies`.

## Quick start

1. **Open Alacrán and let it check for an AI tool.** If you have none, it can install Claude Code for you, and then you sign in with your Claude account. It can also copy in skills you already have in other AI apps; your originals aren't touched.
2. **Name your business.** Alacrán makes a private folder for it. You can also use a folder you already have, or restore a backup.
3. **Answer the first question in the chat:** what do you sell, and who to? Press **Keep** on the Save card to save the answer.
4. **Ask it something real,** or type `/` to see the commands and skills it has.

## A look inside

Made-up sample company. Both are from an earlier version, with the same differences.

<table>
  <tr>
    <td width="50%"><img src="docs/readme/skills-1200.webp" alt="The Skills panel open beside the company chat, listing the company's own skills and starter pack skills" /><br /><sub><b>Skills, beside the chat.</b> Read, edit, add or create the instructions your AI follows.</sub></td>
    <td width="50%"><img src="docs/readme/preferences-1200.webp" alt="Preferences grouped into You, AI, Your data, and App" /><br /><sub><b>Preferences.</b> Your language, your AI tools, your data and backups, and updates.</sub></td>
  </tr>
</table>

## What's in the app

**Chat**

- Each company has one assistant and as many chats as you like. Pick the AI, model and effort in the message box.
- Type `@` to point at one of the company's files, or `/` to run a command or skill. Both work on every AI that can chat.
- Up to twelve chats can work at once, and each one stays ready for two quiet hours. After that it picks up from the saved conversation: about the last 120,000 characters, and it can look up anything older.
- Keep typing while it answers: your messages wait their turn. If an answer is cut off, **Continue** picks it up where it stopped.
- Attach pictures, PDFs and text files. Pictures from the company's folder show up in answers.
- **Skills**, at the top right, opens beside the chat and stays open when you switch chats. In a long chat, the round arrow takes you straight to the latest message.
- Search, pin, rename, archive or delete chats. `⌘K` (Ctrl+K on Linux) jumps to any page, company or chat action.
- Dictate on a Mac, or have an answer read aloud in your computer's own voice.

**Memory**

- When you tell it something new, a Save card appears: **Keep**, **Change** or **Discard**. Each Keep saves that one fact to the folder's history.
- The company file, decisions, notes and look-backs are plain files you can open in any editor.
- Type `/refresh` to check the company file against your newer notes and fix lines that have gone stale.
- Write your standing rules in `definitions/preferences.md`, in the company's folder. Jobs that draft for you follow them.
- Run more than one company? On All companies, drag one company's Share handle onto another. It is one-way, and shares only the summary, recent decisions and definitions.

**Full access, Auto or Ask**

You choose how much it may do on its own, in the message box: for one chat, or for the whole company.

- **Full access** is the default. It runs commands, and opens or changes files anywhere on your computer that you can reach, without asking. That includes the commands it uses for Google, Outlook, GitHub and Beeper, and any tool you set up in your AI yourself, such as a browser tool. It also includes the online apps you switched on for the company.
- **Auto** lets it change most of the company's files without asking. For commands and web pages, the AI tool judges for itself what is safe, and often doesn't ask you.
- **Ask** shows you a card before each edit or command. It works with Claude Code and Google Antigravity. If your own Claude Code settings say to ask first, its chats start here.
- **Full access has a cost.** Text written by someone else, such as a web page or an email, can try to steer the AI, and nobody is asked before it acts. Choose Auto or Ask for a chat that reads text from people you don't trust. [SECURITY.md](SECURITY.md#the-chat-acts-behind-cards) has the details.

**Asking is your OK**

- Ask a chat to send an email, post something in an app you connected, or delete a file, and it does it. At Ask you get a card first.
- **Five stops** are for what you didn't ask for. The assistant is told to stop and show you before money, contracts, irreversible operations, publication, or access changes. This is an instruction to the AI, not a lock.
- Routines, and messages you set to send later, run with nobody there. They can read, and leave you a draft of anything else.
- Whatever still needs you sits in **Waiting for your OK**, at the top of the chat.

**Build with a team**

- Turn it on in the message box and describe the work. You get a checklist to edit before anything starts.
- The chat's own AI does the work, then checks it in a separate, fresh session, for up to 3 rounds, plus 2 more if you ask. Then you press **Approve** to save or **Undo** to put the files back. At Full access or Auto, some clean results save themselves.

**Skills**

- A skill is a set of instructions your AI can follow again. Read, edit and create them beside the chat, or make one from a chat.
- Add more from the built-in packs or from other AI apps on your computer. What you change in the Skills panel is saved to the folder's history. A skill file the chat edits directly is changed, but not saved there.

**Starter packs**

- Ready-made commands and skills for General purpose, Software engineering, Sales, Marketing, Customer support, HR & People, and Leadership team.
- You choose one when you add a company. The very first launch asks what kind of business you have, and only "Software" picks a pack other than General purpose.

**Jobs and routines**

- Type a command such as `/digest` or `/decision` in the chat, and your assistant does that task there.
- A **job** is a fixed task Alacrán runs outside the chat, such as the note it offers to write about a new company. It shows you what changed.
- At Full access or Auto a clean job result saves itself. These wait for you instead: the write-up of your company, the first note about a new company, a digest, the leads, finances and content jobs, and any job marked as reading outside text.
- When the company's default is Ask, every result waits. The one exception, at any level, is a daily job where you ticked **Commit the result for me**: it can save itself, a digest included.
- A **routine** asks your assistant a question at a set time and leaves the answer as an unread chat. It can read but not change anything. Have as many as you like: three are answered at a time and the rest wait their turn. Each is switched on separately on each computer.

**Records and departments**

- Keep records by department, and add departments of your own.

**Apps**

- Connect Google, Outlook, GitHub, Beeper (WhatsApp, iMessage and other chats), and online apps such as Figma or Canva. Or connect more through Composio, with your own Composio key.
- **Online apps and Composio** work in chat with Claude Code only, once you switch them on. It can read there, and send, post or change something when you ask it to.
- **Google, Outlook, GitHub and Beeper** are commands your AI runs. Once one is connected, every chat knows it is there, and the line under the message box names it. At Full access nothing asks first. At Auto Alacrán shows no card, unless one names [a protected file](SECURITY.md#the-chat-acts-behind-cards), and only the AI tool's own check might stop one. To be asked, choose Ask (not on Codex).
- Social media connects through your own Composio account: Instagram, Facebook, LinkedIn, YouTube, TikTok, Reddit, Pinterest, Discord, X and Threads. X and Threads also need a developer app of your own. It posts there when you ask it to.

**Backup**

- Save a company to GitHub, only when you press the button. Alacrán makes a new private repository, or uses the one the folder already has, so check that one is private.

**Advanced mode adds** (switch it on in Preferences › Advanced)

- A built-in Terminal.
- A Files panel beside the chat, opened next to **Skills**. Click a file to open it as a tab, change it and press **Save**. Each save goes into the folder's history, unless git is set to ignore that file, and it won't overwrite a version your assistant wrote meanwhile.
- **Refresh company info**, in Company profile › More settings: run it now, or every day at a time you set. It won't start while an earlier change to the same file is waiting for you.
- **Side by side:** up to four chats on one screen, each working on its own thing, with the company's files and skills beside them.
- **A chat's own copy of the files.** Nothing the chat changes in its copy reaches the company until you look and press **Keep**. The copy starts from the last saved version. At Full access the AI is told to stay in its copy: an instruction, not a lock.
- **Scripts.** Switch on **Scripts can open chats** in Preferences › Advanced to use `alacran-chat` from your own scripts, while Alacrán is open. It opens chats, writes in them and reads the answers. It is off until you switch it on, and while it is on any program running as you can use it. For example: `~/.local/bin/alacran-chat new "My Company" "Draft this week's plan" --wait`
- Skills from a public GitHub address, and companies that start empty.

## Which AI can do what

| AI | Chat | Ask | Team | Apps granted in chat | Terminal |
|---|---|---|---|---|---|
| Claude Code | yes | yes | yes | yes | yes |
| Codex | yes | no | not checked | no | yes |
| Google Antigravity | yes | yes | not checked | no | yes |
| Kiro | no | – | no | no | yes |
| Kimi Code | no | – | no | no | yes |

Claude Code and Google Antigravity offer Full access, Auto and Ask. Codex offers Full access and Auto.

Team runs were built for Claude Code. The switch also shows in Codex and Google Antigravity chats, but we haven't checked team runs there.

Jobs marked as reading other people's words (messages, email, web pages) run only on Claude Code or Kiro, because only those two limit what a job may touch. The digest, leads, finances and content jobs run on any AI, and the notes they read can include messages other people wrote.

To chat with Codex, also run `npm install -g @agentclientprotocol/codex-acp`.

## Prerequisites

- **One AI tool.** Alacrán can install [Claude Code](https://docs.claude.com/en/docs/claude-code/overview) for you. Your AI tool signs in by itself, and Alacrán doesn't store that sign-in. It does store an API key if you paste one on the Apps page.
- **[Git](https://git-scm.com/).** It keeps the history of every company folder. If your Mac doesn't have it, run `xcode-select --install` in the Terminal app.
- **[Node.js](https://nodejs.org/).** Included in the Mac app, and installed by `apt` on Linux. Building from source needs version 20 or newer.
- **Optional:** [`gh`](https://cli.github.com/) for GitHub backups, and [`gog`](https://gogcli.sh) for Google. The Apps page helps you set both up.

## How it works

```mermaid
flowchart TD
    You(["You, in the Alacrán window"]) -->|"chat, or start a job"| App
    Clock(["A daily schedule or routine<br/>(while Alacrán is running)"]) -->|"starts a job or a question"| App

    subgraph Machine["Your machine"]
        direction TB
        App["Alacrán<br/>local server on 127.0.0.1"]
        Repo[("Your company's own git repo<br/>definitions/ · docs/ · notes/ · .agents/skills/")]
        Agent{{"Your AI tool<br/>working in that folder"}}
        Gate{"You review<br/>Approve, Keep, or Discard"}
        Auto["At Full access or Auto: Alacrán commits clean job results itself"]
    end

    Provider(("Your own AI account"))
    Services[("Google · Microsoft · GitHub · Notion · remote apps")]

    App -->|"reads context, builds prompt"| Repo
    App -->|"starts"| Agent
    Agent <-->|"your own API calls"| Provider
    Agent -->|"job diffs, cards"| Gate
    Agent -->|"changes files directly in chat"| Repo
    Gate -->|"approved"| Repo
    Agent -.->|"clean job results"| Auto
    Auto -.-> Repo
    App -.->|"only when you connect them"| Services
```

- **Plain files in your own folders.** The app's own data (settings, chats, things waiting for you) is in `~/.alacran`. If you stop using Alacrán, every company folder still opens and reads like any other.
- **Small, separate commits.** Keep, jobs, skill edits, team runs and files you save yourself become commits of exactly the files involved. Files the chat edits directly are changed but not committed, and so are files you save that git is set to ignore.
- **Two path checks.** When the app itself reads or saves a skill file, [`lib/path-guard.ts`](lib/path-guard.ts) checks it is inside the company, and [`lib/resolve-known-skill.ts`](lib/resolve-known-skill.ts) checks it is a known skill or command.
- **Alacrán works out the diff itself.** It compares the files before and after a job rather than taking the AI's word for it. A job marked as reading outside text never saves itself.

## Privacy

No analytics, telemetry or crash reporting. This is what Alacrán itself sends, or has your AI tool send:

1. **Your prompts, to the AI you picked.** They carry the chat so far, facts about your company, which apps are connected and the account addresses you use there, what linked companies share, and files the AI reads, plus whatever its own tools fetch. Some jobs add messages, unread-mail senders and subjects, or Notion titles. If Google Antigravity is installed, its tool also checks how much of your allowance is left.
2. **A daily, anonymous version check,** and the download when you update.
3. **Your company's files, to GitHub,** only when you press the backup button: to a private repository Alacrán creates, or the one the folder already uses. Restoring copies them back.
4. **A GitHub skill import** you start.
5. **Requests to services you connect:** Composio, remote apps, Microsoft for Outlook, Google and GitHub through their own tools, Beeper, and Notion. Opening the Apps page or a chat checks which of them are signed in.
6. **A web picture or video** in a chat, when you click it.
7. **An Install button** you press. It fetches from that tool's own site, npm or Homebrew.

A command your AI runs can reach further, to any website or service, and at Full access nobody is asked first.

Your voice is never sent anywhere: dictation and reading aloud both happen on your computer.

**Keys you save** stay on your computer in plain files, outside your company's git history. [SECURITY.md](SECURITY.md#what-alacrán-never-does) lists each one and where it is.

## Known limits

- The Mac app isn't notarized by Apple, so the first install needs the Terminal line above.
- There is no Windows app, phone app or hosted service.
- Online apps and Composio work in chat with Claude Code only. Team runs were built for Claude Code and haven't been checked on the other AIs.
- At Full access, the default, nobody is asked before the AI runs a command, changes a file, or sends something with one of your tools or apps, even if text it read tried to steer it. Use Auto or Ask for text from people you don't trust.
- Codex has no Ask. Codex and Google Antigravity follow their own sandboxes, so Alacrán controls less of what they do.
- Schedules and routines run only while Alacrán is open. On Linux, closing the window stops it. On a Mac it keeps running until you Quit, and Preferences can open it when you log in.
- A daily job you missed runs the next time you open Alacrán that day. A routine more than 3 hours late is skipped for the day.
- Files the chat edits directly are changed, but not saved to the folder's history, at every level. Ask your AI to save them there.
- To review every job result yourself, set the company's default to Ask: choose Ask in the message box with **This chat + company default**. If a daily job offers **Commit the result for me**, leave it unticked.
- Remote (`https://`) apps only, and skill imports from public GitHub repositories only.
- This is a one-person project with no support contract.

## Documentation

- [CHANGELOG.md](CHANGELOG.md): every change, with the reasons behind it.
- [CONTRIBUTING.md](CONTRIBUTING.md): how to set up, test and send a change.
- [AGENTS.md](AGENTS.md): the standing rules for anyone, person or AI, changing this code.
- [docs/architecture.md](docs/architecture.md): how the code is put together today.
- [docs/native-app.md](docs/native-app.md): how the Mac and Linux windows work.
- [SECURITY.md](SECURITY.md): the threat model, stored keys, and how to report a problem.
- [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md): fonts, icons and skills from other projects.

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
| `bash scripts/package-linux.sh` | Build the `.deb` (on Debian or Ubuntu) |

**Stack and layout:** Next.js 15 (App Router), React 19, TypeScript, Tailwind v4, Radix primitives, Vitest. Routes live in `app/`, components in `components/` (`components/ui/*` are untouched primitives), logic in `lib/`, starter packs in `templates/`, packaging scripts in `scripts/`, and the website in `landing/`. Calls to the OS, the disk and the clock can be swapped out in tests (`lib/*-impl.ts`). Read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request.

## Source, licence and trademarks

Bug reports and pull requests are welcome via [CONTRIBUTING.md](CONTRIBUTING.md); report security issues privately via [SECURITY.md](SECURITY.md). Alacrán is licensed under the [MIT licence](LICENSE) (company scaffold files use [`templates/company-starter/LICENSE.md`](templates/company-starter/LICENSE.md)). Brand icons come from [Simple Icons](https://simpleicons.org/) via [`scripts/generate-brand-icons.mjs`](scripts/generate-brand-icons.mjs); bundled assets and fonts are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

Third-party names and marks (Claude, Anthropic, Codex, OpenAI, Google, Antigravity, Kiro, Kimi, Microsoft, Outlook, Notion, Beeper, GitHub, Figma, Canva, Vercel, etc.) belong to their respective owners and indicate compatibility only; Alacrán is independent and unaffiliated.
