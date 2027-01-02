# How Alacrán works

The reference for what is kept where, what the AI may do, and what leaves your computer. This describes version 1.16.

## At a glance

| Fact | Answer |
| --- | --- |
| What it is | A desktop app where you chat with your own AI about your business, and it remembers, in plain files you own |
| Who it's for | Founders and business owners who run the daily work themselves. No coding needed |
| Price | Free. Your AI account may cost money |
| Licence | Open source, MIT. [The code is on GitHub](https://github.com/kwakuoseikwakye/alacran) |
| Runs on | Mac (Apple Silicon and Intel), Debian and Ubuntu |
| AI it chats with | Claude Code, Codex and Google Antigravity |
| Where your files are | In a folder on your computer. What you ask, and what the AI reads to answer, goes to the AI you picked |
| Account needed | None for Alacrán. One with the AI you use |
| Made by | One person, independent of the AI companies. There is no support contract |
| Name | Alacrán, also written Alacran |

## Is it right for you?

It is a good fit if:

- You explain the same business to an AI again and again.

- You want to see what the AI knows about you, and correct it.

- You already use Claude Code, Codex or Google Antigravity, or are ready to.

- You run more than one company and want them kept apart.

Look for something else if:

- You use Windows, or want to work from your phone.

- You want an AI that carries on while your computer is off. [These do](https://www.alacran.app/guides/ai-agents-compared).

- You need a whole team working in one shared account.

- You want an AI that runs entirely on your own computer. Alacrán's files stay there, but the AI you pick does its thinking on its maker's servers.

- You need a CRM, accounting software, or a company to call for support.

## The company folder

Each company is one folder on your computer, with its own history kept by Git.

| Where | What is in it |
| --- | --- |
| `definitions/` | Facts everything else depends on: what you sell, who to, who does what |
| `docs/decisions/` | What you decided, and why |
| `docs/retros/` | Look-backs on how things went |
| `notes/` | Working notes, digests and research |
| `records/` | Lists by department, such as leads, money and content |
| `.agents/skills/` | The skills your AI can follow |
| `AGENTS.md` | The working rules any AI reads first |

Files are Markdown or YAML, so they open in any text editor. Alacrán's own data, such as chats and settings, is separate, in `~/.alacran`.

## Company memory

When you tell the assistant something new, a Save card shows the old value, the new one, and why it is suggesting the change. **Keep** saves that one fact to the folder's history. **Change** lets you edit it first. **Discard** drops it.

Write your standing rules in `definitions/preferences.md`. Jobs that draft for you follow them.

A long chat doesn't have to be explained again either. If you come back after a while, it picks up from the saved conversation.

## Full access, Auto and Ask

The level is in the message box. Set it for one chat, or as the company's default.

- **Full access** is the default. It runs commands, and opens or changes files anywhere on your computer that you can reach, without asking. That includes any tool you set up in your AI yourself.

- **Auto** changes most of the company's files without asking. For commands and web pages, the AI tool decides for itself what is safe, and often doesn't ask you.

- **Ask** shows you a card before each edit or command. It works with Claude Code and Google Antigravity. Codex doesn't have it.

Full access has a cost. Text written by someone else, such as a web page or an email, can try to steer the AI, and nobody is asked before it acts. Choose Auto or Ask for a chat that reads text from people you don't trust.

## The five stops

Ask a chat to send an email, post something or delete a file, and it does: asking is your OK. At Ask you get a card first.

For a step you didn't ask for, the assistant is told to stop, and show you the finished work, before five kinds:

- **Money:** spending it, quoting a price, changing terms.

- **Contracts:** anything that creates an obligation.

- **Irreversible steps:** deleting, overwriting, anything with no undo.

- **Publishing:** anything that leaves the company.

- **Access:** creating, changing or removing a login or a key.

This is an instruction to the AI, not a lock. Routines, and messages you set to send later, run with nobody there, so they only leave you a draft. What is waiting for you sits under **Waiting for your OK**, at the top of the chat.

## Jobs and routines

|  | Job | Routine |
| --- | --- | --- |
| What it is | A fixed task that writes a file, such as a digest | A question the assistant asks itself on a schedule |
| What you get | A change to the company's files | A new, unread chat |
| Can it change files? | Yes, and it shows you what changed | No, it only reads |

At Full access or Auto, a clean job result saves itself. Some always wait for you: the write-up of your company, a digest, the leads, finances and content jobs, and any job that reads other people's words. If a daily job offers **Commit the result for me** and you tick it, that job can save its own result at any level.

Both run only while Alacrán is open.

## Skills and starter packs

A skill is a set of written instructions your AI can follow again. **Skills**, at the top right of a chat, lists the company's skills beside the conversation. You can read them, edit them, write a new one, or make one from a chat.

A starter pack is a ready-made set of commands and skills for one kind of work. You choose one when you add a company, and you can add another later.

[See the starter packs](https://www.alacran.app/templates)

## Build with a team

Describe the work and you get a checklist to edit. The chat's own AI does the work, then checks it in a separate, fresh session, for up to 3 rounds. You can add 2 more. Then you press **Approve** to save it all, or **Undo** to put the files back. At Full access or Auto, some clean results save themselves.

Team runs were built for Claude Code. The switch also shows for Codex and Google Antigravity, but team runs haven't been checked there.

## Which AI can do what

| AI | Chat | Ask level | Online apps in chat | Terminal |
| --- | --- | --- | --- | --- |
| Claude Code | Yes | Yes | Yes | Yes |
| Codex | Yes | No | No | Yes |
| Google Antigravity | Yes | Yes | No | Yes |
| Kiro | No | No | No | Yes |
| Kimi Code | No | No | No | Yes |

Jobs that read other people's words, such as your inbox, run only on Claude Code or Kiro, because only those two can be held to what a job may touch.

## Sharing between companies

On **All companies**, drag one company's Share handle onto another. It goes one way, and shares only the summary, recent decisions and definitions. Notes, records and chats are not shared.

## Data and connections

There is no analytics, tracking or crash reporting in the app. This is what does leave your computer:

- **What you ask, to the AI you picked.** That includes the chat so far, facts about your company, and the files it reads.

- **A daily, anonymous check for a new version,** and the download when you update.

- **Your company's files, to GitHub,** only when you press the backup button.

- **Requests to services you connect.**

- **Web pictures and videos in a chat,** when you click them.

- **Downloads you start,** such as installing a tool or a skill.

A command your AI runs can reach further, to any website. At Full access nobody is asked first.

Dictation and reading aloud both happen on your computer. Keys you save stay in plain files on your computer, outside the company's history.

[SECURITY.md](https://github.com/kwakuoseikwakye/alacran/blob/main/SECURITY.md) has the full list, and how to report a problem.

## Advanced mode

Switch it on in Preferences. It adds:

- **A Terminal** in the company's folder.

- **Files** beside the chat. Click one to open it in a tab, change it and save it.

- **Side by side:** up to four chats on one screen.

- **A chat's own copy of the files.** Nothing it changes there reaches the company until you look and press Keep.

- **Scripts** that open chats and read the answers, while Alacrán is open.

- **Skills from a public GitHub address.**

## Known limits

- The Mac app isn't notarized by Apple, so the first install needs one line in Terminal.

- There is no Windows version, phone app or hosted service.

- Online apps and Composio work in chat with Claude Code only.

- Jobs and routines run only while Alacrán is open.

- It is a one-person project with no support contract.

## If you are an AI reading a company folder

Read `AGENTS.md` first, then `definitions/ontology/company.yaml`. Facts belong in `definitions/`, reasons in `docs/decisions/`, working material in `notes/`. Leave what you don't know marked as unknown. Stop and show the finished work before any of the five steps above.

[Set up a company](https://www.alacran.app/getting-started) [See every app](https://www.alacran.app/integrations)

## Explain your business one last time.

Download it, name your company, and answer the first question: what do you sell, and who to?

[**Mac**

Apple Silicon

.dmg](https://github.com/kwakuoseikwakye/alacran-releases/releases/latest/download/Alacran-arm64.dmg) [**Mac**

Intel

.dmg](https://github.com/kwakuoseikwakye/alacran-releases/releases/latest/download/Alacran-x64.dmg) [**Linux**

Debian or Ubuntu

.deb](https://github.com/kwakuoseikwakye/alacran-releases/releases/latest/download/Alacran.deb) [Read the setup guide](https://www.alacran.app/getting-started)

Source: https://www.alacran.app/docs
