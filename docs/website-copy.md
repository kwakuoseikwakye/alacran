# Alacrán website copy

Version 2.2 · 31 December 2026 · Written against Alacrán 1.16.1 · Language: English

This file is the single source of the words on www.alacran.app. `landing/build-site.py` turns it into the pages. Only the text under each page's **Website copy** heading is published. Everything else here is for the person editing.

## Editing rules (not published)

- **Describe the app that ships.** `README.md` and `SECURITY.md` are the authority. If a release changes what they say, change this file in the same release.
- Write for a business owner who does not code. Short sentences. Name things the way the app's screens do: Keep, Change, Discard, Approve, Waiting for your OK, Full access, Auto, Ask, Apps, Company profile.
- "Alacrán" in visible text, "Alacran" in filenames and download links.
- Files are on the owner's computer. Prompts, and the files the AI reads, go to the AI they picked. Say both.
- The five stops are an instruction to the AI, not a lock. Never write that Alacrán can't send, pay or publish.
- The app is free. The AI account may cost money.
- No customer counts, quotes, ratings, time savings or benchmarks. There are none to report.
- Examples use one made-up company, Oven Street Bakery, and are labelled as an example.
- Privacy and Terms are the published legal text. Change them only when the owner approves the new wording.

## What people search for, and which page answers it (not published)

From Google's own search suggestions, 29 and 30 December 2026. They show how people word a question, not how many ask it. Put the words in the title and the first sentence, once. Don't repeat them down the page.

| People type | Page |
|---|---|
| ai that remembers everything, how to make claude remember across chats, how to make chatgpt remember, ai second brain | `/guides/ai-that-remembers` |
| claude code for non coders, claude code for business owners, claude code gui | `/guides/claude-code-for-business` |
| claude cowork alternative open source, claude cowork alternative free | `/guides/claude-cowork-alternative` |
| claude code desktop app linux, codex desktop app linux, codex gui for linux, claude cowork linux | `/guides/claude-code-codex-linux` |
| grok bot alternative, grok bot open source alternative, grok bot free alternative, grok bot for small business | `/guides/grok-bot-alternative` |
| openmausbot vs, mausbot review | `/guides/openmausbot-vs-alacran` |
| grok bot vs muse vs dots, meta muse alternatives, openclaw alternatives for business, hermes agent alternatives, claude cowork vs grok bot | `/guides/ai-agents-compared` |
| ai assistant for small business owners, best ai for small business | `/use-cases` |
| ai whatsapp summary, summarize unread emails | `/departments/messages` |
| ai for small business marketing, ai for small business social media | `/departments/content` |

"Alacrán" alone finds scorpions and a band, so a title always says what the thing is as well.

What the guides say about other companies' products comes from those companies' own pages, with a link and the date it was read. Read them again before changing the date.

How the builder reads this file: `**Label** → \`/route\`` is a link. A line made only of those is a row of buttons. `**Label:** text` is a labelled line. A fenced block marked `chat` is drawn as an Alacrán chat, with `you:`, `ai:`, `files:`, `save:` and `draft:` lines. `~~word~~` in the home headline is the crossed-out word. In the home page's Gather part, each sentence of the heading is one line of the scroll scene, and each list item is a note that goes into the folder.

---

## 01. Home

Route: `/`

SEO title: **AI that remembers your business | Alacrán for Mac and Linux**

Meta description: **A free, open-source desktop app that gives Claude Code, Codex or Google Antigravity a lasting memory of your business, in plain files on your computer.**

### Website copy

#### Hero

# AI that ~~forgets~~ remembers your business.

Chat with your own AI about your company and it already knows the background. What it learns is kept in plain files, in a folder you own.

**Download Alacrán** · **See a normal morning** → `#day`

Free and open source, for Mac and Linux. Runs on your own Claude, Codex or Google Antigravity account.

#### Gather

## You know all of this. A new chat knows none of it. So write it down once.

- Hold the rye price until 1 March
- Northstar wants sliced rye on Saturdays
- Both ovens are full by 4am on Fridays
- Holiday orders close at noon, 23 December
- Harbour Hotel asked about breakfast baskets
- The cafés budget by quarter
- Standing order: 14 sourdough, 6 rye
- Delivered before 6:30, six mornings a week

#### Memory

## Your company's memory is a folder.

It isn't a profile on someone else's server. Open the files in any editor, copy them, back them up. If you stop using Alacrán, every one of them still opens.

#### Day

## A normal morning with it.

### Ask what you already decided

It reads your files before it answers, and lists the ones it used underneath, so you can check.

### Hand it the writing

Replies, plans, proposals, posts, all from what it already knows. Ask for a draft and you get one to check. Ask it to send, through an app you connected, and it sends.

### Let it start without you

A routine asks your question at a set time and leaves the answer as an unread chat. It can read, but it can't change anything. It runs while Alacrán is open.

### Keep your companies apart

Each one has its own folder, chats and memory. If two of them should know about each other, one can share its summary, recent decisions and definitions. It only goes one way.

#### Control

## You decide how much it does alone.

Pick a level in the message box, for one chat or for the whole company. You can change it whenever you like.

| What it wants to do | Full access | Auto | Ask |
|---|---|---|---|
| Save a new fact you told it | Shows a Save card | Shows a Save card | Shows a Save card |
| Change files in your company | Goes ahead | Goes ahead | Asks first |
| Run a command | Goes ahead | The AI tool judges if it's safe | Asks first |
| Send or post something you asked for | Goes ahead | The AI tool judges if it's safe | Asks first |
| Send or post something you didn't ask for | Told to stop first | Told to stop first | Asks first |
| Save the result of a finished job | Clean ones save themselves | Clean ones save themselves | Waits for your OK |

When you ask for something, that is your OK. For a step you didn't ask for, it is told to stop before money, contracts, anything irreversible, publishing, and access. That is an instruction to the AI, not a lock. For a chat that reads text from people you don't trust, choose Auto or Ask.

**Read how the levels work** → `/docs#levels`

#### AI

## Bring the AI you already use.

Alacrán has no AI of its own and no account to create. The memory is in your folder, so you can switch AI later and carry on.

#### More

## Also in the app

**Starter packs.** Ready-made commands for sales, marketing, support, hiring, software and leadership. **See the packs** → `/templates`

**Skills.** Teach it your way of doing a job once. Write a skill yourself, or make one from a chat. **About skills** → `/docs#skills`

**Build with a team.** The AI does the work, then checks it in a separate, fresh session. You approve the result or undo it. **How a team works** → `/docs#team`

**Apps.** Google, Outlook, GitHub, and WhatsApp, iMessage and other chats through Beeper. **See every app** → `/integrations`

**Records and departments.** Keep leads, money, content or anything else by department, each entry in a plain file. **About records** → `/how-to-use#records`

**Talk instead of typing.** Dictate on a Mac, or have an answer read aloud. Your voice never leaves your computer.

**Backup.** A copy in a private repository on your own GitHub, only when you press the button.

**Advanced mode.** A built-in Terminal, your files beside the chat, and up to four chats on one screen. **What it adds** → `/docs#advanced`

#### FAQ

## Fair questions

**What is Alacrán?**

Alacrán is a free, open-source desktop app for Mac and Linux that gives your AI a lasting memory of your business. You chat with your own Claude Code, Codex or Google Antigravity, and what it learns is kept in plain files, in a folder you own.

**How is this different from the memory in ChatGPT or Claude?**

Theirs is kept in your account with them, and it works with their AI. This one is a folder on your computer that you can open, correct and copy, and any of the AIs above can read it. Here is [how to make AI remember your business](/guides/ai-that-remembers).

**Is it really free?**

Yes. The app is free and open source, under the MIT licence. You use your own AI account, and that company may charge you.

**Do I need to be technical?**

You don't need to code. On a Mac there is one line to paste into the Terminal app the first time, because Apple hasn't checked (notarized) Alacrán yet. The setup guide shows you exactly where.

**Does my information leave my computer?**

Your company's folder stays on your computer. What you ask, and the files the AI reads to answer, go to the AI you picked. Anything you connect or back up goes to that service. There is no Alacrán account, and no tracking in the app.

**Will it send or post things without me?**

When you ask it to, it does. For anything you didn't ask for, it is told to stop and show you first, which is an instruction to the AI and not a lock. If you want a card every time, choose Ask. A routine can't send anything: it leaves you a draft.

**What happens if I switch AI?**

Nothing is lost. The memory is in your folder, not inside the AI. Pick another one in the message box and carry on.

**Which computers does it run on?**

Macs, both Apple Silicon and Intel, and Debian or Ubuntu Linux. There is no Windows version and no phone app.

**Who makes it?**

One person, in the open. The code is on GitHub. There is no support contract, but you can write to [contact@alacran.app](mailto:contact@alacran.app).

#### Final call to action

## Explain your business one last time.

Download it, name your company, and answer the first question: what do you sell, and who to?

---

## 02. Get started

Route: `/getting-started`

SEO title: **Install Alacrán on a Mac, Ubuntu or Debian | Setup guide**

Meta description: **Install Alacrán, connect Claude Code or another AI, name your company and get a first useful answer about your own business. Step by step, no coding.**

### Website copy

# Set up Alacrán

Install it, connect your AI, name your company, and get a first answer about your own business.

**Download Alacrán**

## Before you start

**A Mac, or a Debian or Ubuntu computer.** There are two Mac downloads. Step 1 shows you which one is yours.

**Git.** It keeps the history of each company folder. If your Mac doesn't have it, open the Terminal app and run the line below.

Command: `xcode-select --install`

**An AI account.** Claude Code is the simplest choice: Alacrán can install it for you, and you sign in with your own paid Claude plan. Codex and Google Antigravity can chat in Alacrán too. The app is free; what your AI costs is between you and that company.

## 1. Install and open Alacrán

**On a Mac:** Do these five things in order.

1. Find your chip. Click the Apple menu, then **About This Mac**. “Chip: Apple M1” or newer means Apple Silicon. “Processor: Intel” means Intel.
2. Press **Download Alacrán** and pick the file for your chip.
3. Open the downloaded `.dmg` and drag Alacrán into Applications.
4. Open Terminal (press Cmd+Space, type Terminal, press Return). Paste the line below and press Return. Command: `xattr -cr "/Applications/Alacran.app"`
5. Open Alacrán from your Applications folder.

**Why step 4 exists:** Apple hasn't notarized Alacrán, because that needs a paid Apple Developer account. Until you run that line once, your Mac may say “Alacrán is damaged and can’t be opened”. It isn't damaged. The line clears the flag your browser put on this one download. Use it only on the app you downloaded from this site or the official releases page. Updates from inside the app don't need it.

**On Debian or Ubuntu:** Open Terminal, go to the folder with the download (usually Downloads) and run the line below. Use it only on the file you downloaded from this site or the official releases page. Then open Alacrán from your applications menu.

Command: `sudo apt install ./Alacran.deb`

**You will see:** The “Welcome to Alacrán” screen, with three steps across the top: Your AI, Your company, Your first chat.

## 2. Connect your AI

Alacrán looks for an AI tool that is already on your computer. If yours says **Ready**, press **Next**.

If you don't have one, Alacrán can install Claude Code for you. Sign in with your Claude account, come back, and press **Check again**.

**You will see:** Your AI tool in the list, marked Ready.

## 3. Name your company

Type its name and, if you like, pick what kind of business it is. Press **Create company**. Alacrán makes a private folder for it on your computer.

Already have one? Choose **Use a folder you already have**, or **Restore from GitHub** if you backed one up.

**You will see:** Your company's name on the card, and then its first chat.

## 4. Answer the first question

The chat asks what you sell, and who to. Answer in your own words. It then offers to save what you said:

- **Keep** saves it to your company file.
- **Change** lets you correct the wording first.
- **Discard** saves nothing.

**You will see:** A Save card under the answer. Nothing goes into your company file until you press Keep.

## 5. Ask it something real

Try one of these, or type `/` to see the commands it already knows.

> What do you know about us so far, and what is missing?

> Draft a short introduction to my business. Mark anything I should confirm.

**You will see:** An answer based on what you saved, with the files it used listed underneath.

## 6. Choose how much it does alone

New chats start at **Full access**, which means it can run commands and change files without asking you. If you would rather approve each step, press **Full access** in the message box and choose **Ask**. You can set that for one chat or for the whole company.

**You will see:** The level's name in the message box, next to the AI you picked.

**Compare the three levels** → `/docs#levels`

## If something goes wrong

**My Mac says the app is damaged.** Go back to step 1 and run the line in number 4. It isn't damaged.

**No AI is marked Ready.** Finish signing in to it, then press **Check again**.

**An answer stopped halfway.** Press **Continue** and it picks up where it stopped.

**A routine didn't run.** Routines run only while Alacrán is open. One that is more than 3 hours late is skipped for that day.

**I closed the window. Is it still working?** On a Mac, yes, until you choose Quit. On Linux, closing the window stops it.

## Where to go next

**Everyday use** → `/how-to-use`

**Pick a starter pack** → `/templates`

**Connect an app** → `/integrations`

---

## 03. Everyday use

Route: `/how-to-use`

SEO title: **How to use AI in your business every day | Alacrán**

Meta description: **Simple habits for running a business with AI: ask your own files, record why you decided something, hand over real work, and get a weekly plan by itself.**

### Website copy

# Use AI in your business, every day

You don't have to learn the whole app. These are the habits that make the memory worth having.

## Ask before you dig

Ask about your own business the way you would ask a colleague. It reads your company's files, answers, and lists what it used.

> What did we decide about the rye price, and who have we told?

> What has to happen before we reopen on 2 January?

If the answer is wrong, the file is usually out of date. Tell it what changed, and keep the correction.

## Tell it when something changes {#template}

Mention it in passing, in any chat. When you say something your company file should know, a Save card appears with the old line crossed out and the new one below it.

```chat
you: Friday mornings are our limit now, both ovens are full by 4am. The driver problem is solved.
ai: Noted. Your company file still says the bottleneck is finding a second driver, so I'd replace it.
save: Product · bottleneck | Finding a second driver | Oven space on Friday mornings: both ovens are full by 4am
```

Type `/refresh` now and then. It compares your company file with your newer notes and offers to fix the lines that have gone stale.

## Write down why you decided {#decisions}

Six months later, the choice is easy to find and the reason is gone. Type `/decision`, or just ask, and it writes a dated note with what you chose, what you turned down, and what would change your mind.

> Write up why we are holding the rye price until March. Include what we rejected.

## Hand over real work

Ask for the finished thing, not advice about it: a reply, a proposal, a plan, a page of text. It starts from your files, so you skip the briefing.

For bigger jobs, switch on **Build with a team** in the message box. You get a checklist to edit first. Then the AI does the work and checks it in a separate, fresh session, and you press **Approve** or **Undo**.

Whatever needs you is under **Waiting for your OK** at the top of the chat. A red dot beside a chat means the same thing: this one needs you.

## Point at files and run commands {#commands}

Type `@` to point it at one of your company's files. Type `/` to run a command or a skill. These come with every company:

| Command | What it does |
|---|---|
| `/digest` | Turns your recent notes into one dated summary |
| `/decision` | Records a decision and the reasons for it |
| `/retro` | Looks back at how something went, and the one change worth making |
| `/refresh` | Checks the company file against your newer notes |
| `/check-inbox` | Summarises unread mail from your Google account. Reads only |
| `/check-messages` | Writes down what your chats in Beeper said in the last day. Reads only |

## Keep records by department {#records}

Records are lists the company keeps: leads, money, content, or anything you add. Each is a plain file. On the Records page you can add a department of your own, such as Legal or Support, with its own list.

Keep them true. A summary is only as good as the records behind it.

## Ask the same thing every week {#routines}

In **Company profile**, add a routine: a question, a time, and the days. The answer arrives as an unread chat. Routines read your files but can't change them, and they run while Alacrán is open.

> Every Monday at 7:30: what has to happen this week, and what is still open from last week?

## Give a chat one job {#assistant}

Open a chat's setup and give it an icon, a department or skill to focus on, and one standing instruction, such as “answer in two lines”. Pin it, and it behaves like a specialist. It still shares the same company memory as every other chat.

On a Mac you can dictate instead of typing. On any computer you can have an answer read aloud.

## Look after the history

Every fact you keep, and every result you approve, goes into the folder's history, so you can go back. Files a chat edits directly are changed but not added to the history. If one matters, ask it to save the file there.

**Backup to GitHub** is in Preferences. It copies a company to a private repository on your own account when you press the button.

**Ideas for what to ask** → `/use-cases`

---

## 04. Documentation

Route: `/docs`

SEO title: **Alacrán documentation | Memory files, access levels, skills**

Meta description: **What Alacrán is, what it costs and what it runs on. Then how it works: the company folder, Full access, Auto and Ask, jobs, skills, and where data goes.**

### Website copy

# How Alacrán works

The reference for what is kept where, what the AI may do, and what leaves your computer. This describes version 1.16.

## At a glance {#facts}

| Fact | Answer |
|---|---|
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

## Is it right for you? {#fit}

It is a good fit if:

- You explain the same business to an AI again and again.
- You want to see what the AI knows about you, and correct it.
- You already use Claude Code, Codex or Google Antigravity, or are ready to.
- You run more than one company and want them kept apart.

Look for something else if:

- You use Windows, or want to work from your phone.
- You want an AI that carries on while your computer is off. [These do](/guides/ai-agents-compared).
- You need a whole team working in one shared account.
- You want an AI that runs entirely on your own computer. Alacrán's files stay there, but the AI you pick does its thinking on its maker's servers.
- You need a CRM, accounting software, or a company to call for support.

## The company folder {#folder}

Each company is one folder on your computer, with its own history kept by Git.

| Where | What is in it |
|---|---|
| `definitions/` | Facts everything else depends on: what you sell, who to, who does what |
| `docs/decisions/` | What you decided, and why |
| `docs/retros/` | Look-backs on how things went |
| `notes/` | Working notes, digests and research |
| `records/` | Lists by department, such as leads, money and content |
| `.agents/skills/` | The skills your AI can follow |
| `AGENTS.md` | The working rules any AI reads first |

Files are Markdown or YAML, so they open in any text editor. Alacrán's own data, such as chats and settings, is separate, in `~/.alacran`.

## Company memory {#memory}

When you tell the assistant something new, a Save card shows the old value, the new one, and why it is suggesting the change. **Keep** saves that one fact to the folder's history. **Change** lets you edit it first. **Discard** drops it.

Write your standing rules in `definitions/preferences.md`. Jobs that draft for you follow them.

A long chat doesn't have to be explained again either. If you come back after a while, it picks up from the saved conversation.

## Full access, Auto and Ask {#levels}

The level is in the message box. Set it for one chat, or as the company's default.

- **Full access** is the default. It runs commands, and opens or changes files anywhere on your computer that you can reach, without asking. That includes any tool you set up in your AI yourself.
- **Auto** changes most of the company's files without asking. For commands and web pages, the AI tool decides for itself what is safe, and often doesn't ask you.
- **Ask** shows you a card before each edit or command. It works with Claude Code and Google Antigravity. Codex doesn't have it.

Full access has a cost. Text written by someone else, such as a web page or an email, can try to steer the AI, and nobody is asked before it acts. Choose Auto or Ask for a chat that reads text from people you don't trust.

## The five stops {#stops}

Ask a chat to send an email, post something or delete a file, and it does: asking is your OK. At Ask you get a card first.

For a step you didn't ask for, the assistant is told to stop, and show you the finished work, before five kinds:

- **Money:** spending it, quoting a price, changing terms.
- **Contracts:** anything that creates an obligation.
- **Irreversible steps:** deleting, overwriting, anything with no undo.
- **Publishing:** anything that leaves the company.
- **Access:** creating, changing or removing a login or a key.

This is an instruction to the AI, not a lock. Routines, and messages you set to send later, run with nobody there, so they only leave you a draft. What is waiting for you sits under **Waiting for your OK**, at the top of the chat.

## Jobs and routines {#jobs}

| | Job | Routine |
|---|---|---|
| What it is | A fixed task that writes a file, such as a digest | A question the assistant asks itself on a schedule |
| What you get | A change to the company's files | A new, unread chat |
| Can it change files? | Yes, and it shows you what changed | No, it only reads |

At Full access or Auto, a clean job result saves itself. Some always wait for you: the write-up of your company, a digest, the leads, finances and content jobs, and any job that reads other people's words. If a daily job offers **Commit the result for me** and you tick it, that job can save its own result at any level.

Both run only while Alacrán is open.

## Skills and starter packs {#skills}

A skill is a set of written instructions your AI can follow again. **Skills**, at the top right of a chat, lists the company's skills beside the conversation. You can read them, edit them, write a new one, or make one from a chat.

A starter pack is a ready-made set of commands and skills for one kind of work. You choose one when you add a company, and you can add another later.

**See the starter packs** → `/templates`

## Build with a team {#team}

Describe the work and you get a checklist to edit. The chat's own AI does the work, then checks it in a separate, fresh session, for up to 3 rounds. You can add 2 more. Then you press **Approve** to save it all, or **Undo** to put the files back. At Full access or Auto, some clean results save themselves.

Team runs were built for Claude Code. The switch also shows for Codex and Google Antigravity, but team runs haven't been checked there.

## Which AI can do what {#agents}

| AI | Chat | Ask level | Online apps in chat | Terminal |
|---|---|---|---|---|
| Claude Code | Yes | Yes | Yes | Yes |
| Codex | Yes | No | No | Yes |
| Google Antigravity | Yes | Yes | No | Yes |
| Kiro | No | No | No | Yes |
| Kimi Code | No | No | No | Yes |

Jobs that read other people's words, such as your inbox, run only on Claude Code or Kiro, because only those two can be held to what a job may touch.

## Sharing between companies {#sharing}

On **All companies**, drag one company's Share handle onto another. It goes one way, and shares only the summary, recent decisions and definitions. Notes, records and chats are not shared.

## Data and connections {#data-and-connections}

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

## Advanced mode {#advanced}

Switch it on in Preferences. It adds:

- **A Terminal** in the company's folder.
- **Files** beside the chat. Click one to open it in a tab, change it and save it.
- **Side by side:** up to four chats on one screen.
- **A chat's own copy of the files.** Nothing it changes there reaches the company until you look and press Keep.
- **Scripts** that open chats and read the answers, while Alacrán is open.
- **Skills from a public GitHub address.**

## Known limits {#limits}

- The Mac app isn't notarized by Apple, so the first install needs one line in Terminal.
- There is no Windows version, phone app or hosted service.
- Online apps and Composio work in chat with Claude Code only.
- Jobs and routines run only while Alacrán is open.
- It is a one-person project with no support contract.

## If you are an AI reading a company folder {#for-agents}

Read `AGENTS.md` first, then `definitions/ontology/company.yaml`. Facts belong in `definitions/`, reasons in `docs/decisions/`, working material in `notes/`. Leave what you don't know marked as unknown. Stop and show the finished work before any of the five steps above.

**Set up a company** → `/getting-started`

**See every app** → `/integrations`

---

## 05. Starter packs

Route: `/templates`

SEO title: **AI skills for sales, marketing, support and HR | Alacrán**

Meta description: **Seven free starter packs of ready-made AI commands and skills: general, sales, marketing, customer support, HR, leadership and software engineering.**

### Website copy

# Start with the work you do

A starter pack gives a new company ready-made commands and skills. Pick one when you add the company. You can add another later, and nothing you have changes.

## General purpose

The plain starter, for any kind of business. Every other pack includes these too.

Commands: `/digest`, `/decision`, `/retro`, `/refresh`, `/check-inbox`, `/check-messages`

Try first: “What do you know about us so far, and what is missing?”

## Sales

From one follow-up to the whole pipeline, using what you know about each lead.

Commands: `/follow-up-lead`, `/draft-proposal`, `/pipeline-review`

Try first: “Who haven't we spoken to in two weeks? Draft a follow-up for each, and don't promise a date.”

## Marketing

Campaigns and posts that start from what you really offer.

Commands: `/draft-campaign`, `/campaign-status`, `/campaign-recap`

Skills: Positioning, Marketing plan, Content strategy, Copywriting, SEO audit, Analytics, Emails, Social, Launch, Conversion

Try first: “Use the product-marketing skill to write down who we are for.”

## Customer support

Sort what comes in, and answer from your own policies.

Commands: `/triage-ticket`, `/draft-response`, `/escalate-ticket`, `/ticket-trends`

Skills: Customer support

Try first: “Draft a reply to this message from our returns policy. Tell me if it needs a decision from me.”

## HR & People

Hiring, and the paperwork around it. It never makes the hiring decision.

Commands: `/screen-candidate`, `/draft-offer`, `/draft-rejection`, `/hiring-pipeline-review`

Skills: Recruiting, Job descriptions, Interviewing, Offers, Onboarding, Performance, Pay and benefits, Employee relations, Policies, Compliance, Engagement, Offboarding

Try first: “Write a job description for a second driver, from what we know about the round.”

## Leadership

What happened, what to decide, and what to tell people outside.

Commands: `/weekly-briefing`, `/decision-prep`, `/investor-update`

Try first: “Turn the question of a second oven into a one-page decision with the options.”

## Software engineering

Plan, build, check and ship, with the reasons for the product close by.

Commands: `/plan-feature`, `/write-tests`, `/debug-issue`, `/code-review`, `/prep-release`

Skills: Specs, Architecture, API design, Testing, Debugging, Code review, Security review, Documentation, DevOps, Reading old code

Try first: “Plan this feature from our notes and past decisions. List what you are assuming.”

## Make it yours

A pack is a starting point, made of plain files. Edit any skill you add, write your own, or turn a chat that went well into one. On first launch, Alacrán asks what kind of business you have. “Software” starts with the Software engineering pack, and everything else starts with General purpose.

**Set up a company** → `/getting-started`

---

## 06. Apps

Route: `/integrations`

SEO title: **Connect AI to Gmail, Outlook, WhatsApp, GitHub | Alacrán**

Meta description: **What Alacrán connects to and what each app can really do: Claude Code, Codex, Google Antigravity, Gmail, Outlook, WhatsApp through Beeper, Notion and more.**

### Website copy

# Connect the apps you already use

You need one AI tool. Everything else is optional, and each app below says what it can really do.

## The AI that does the work

Pick one. You sign in to it with your own account.

| App | What it is | In Alacrán |
|---|---|---|
| Claude Code | Anthropic's AI agent | Chat and Terminal |
| Codex | OpenAI's AI agent | Chat and Terminal |
| Google Antigravity | Google's AI agent | Chat and Terminal |
| Kiro | Amazon's AI agent | Terminal |
| Kimi Code | Moonshot AI's agent | Terminal |

## Ready in every chat

Connect one of these on the Apps page and every chat knows it is there. Your AI uses them as commands: to look things up, and to send or change something when you ask. Choose **Ask** if you want a card each time.

| App | What it reaches |
|---|---|
| Google | Gmail, Calendar and Drive, from your own Google account |
| Outlook | Mail and calendar from Outlook.com and Microsoft 365 |
| GitHub | Your code, and a private backup of each company |
| Beeper | WhatsApp, iMessage, Signal, Telegram and other chats in one place |

## Switched on for each company

You choose which company may use these, in Company profile. They work in chat with Claude Code. Ask for something to be sent or changed there, and it does it. At Ask you get a card first.

| App | What your assistant can do |
|---|---|
| Figma | Read your designs, and change them when you ask |
| Canva | What Canva's own connection allows, when you ask |
| Lovable | What Lovable's own connection allows, when you ask |
| Docusign | What Docusign's own connection allows, when you ask |
| Vercel | What Vercel's own connection allows, when you ask |
| freee | What freee's own connection allows, when you ask |

Notion works differently: `/check-notion` reads the pages you shared with it and writes a summary into your notes.

## Social media and more, through Composio

Composio is a separate service that links to many apps with one key. It is off until you add your own. What your assistant reads and posts there passes through Composio, under your account. It posts when you ask it to.

| App | What to know |
|---|---|
| Instagram | Needs a Business or Creator account |
| Facebook | The Pages you manage, not a personal profile |
| LinkedIn | Your profile and your company page |
| YouTube | Your channel, its videos and comments |
| TikTok | TikTok may keep posts from other apps private |
| Reddit | Posts and comments in the communities you follow |
| Pinterest | Your boards and pins |
| Discord | A bot in the servers you run |
| X | Needs your own X developer app |
| Threads | Needs your own Meta developer app |

## Before you connect something

**Do I need any of this to start?**

Only the AI. Add an app when a real task needs it.

**Is anything sent to Alacrán?**

No. The app talks to each service straight from your computer. Composio is the one that sits in between, and only if you switch it on.

**Do connected apps cost extra?**

Not from Alacrán. Your accounts with those services stay between you and them.

Disclosure: **Names and logos belong to their owners and are here only to say what works with what. Not every tool shows a logo.**

**Read what leaves your computer** → `/docs#data-and-connections`

---

## 07. Use cases

Route: `/use-cases`

SEO title: **AI for small business owners: what to ask first | Alacrán**

Meta description: **Real things to ask an AI assistant that knows your small business: plan the week, answer a customer, write a proposal, catch up on messages, check costs.**

### Website copy

# What to ask an AI that knows your business

The best first task is one you already have to do today. Copy one of these and swap in your own details.

## Plan the week

**When:** It's Monday, and what matters is spread over notes, chats and your head.

**Ask:** “What has to happen this week, and what is still open from last week? Say where each item comes from.”

**You get:** A short list with the note or decision behind each point. Make it a routine and it is waiting when you sit down.

## Answer a customer properly

**When:** Someone asks about something you settled weeks ago.

**Ask:** “Northstar asked if we can hold their rye price through spring. What did we decide? Draft the reply.”

**You get:** The decision, the date you made it, and a reply that matches. You send it, or tell it to.

Link: **More for customers** → `/departments/customers`

## Turn a conversation into a proposal

**When:** The call went well, and now somebody has to write it up.

**Ask:** “Draft a two-week trial for Harbour Hotel from my notes. Leave the prices blank.”

**You get:** A finished draft with gaps where only you know the answer.

## Write posts that sound like you

**When:** You know your trade, and still start every post from nothing.

**Ask:** “Five post ideas for the new seeded rye, in the voice of our last posts. Mark any claim I need to check.”

**You get:** Ideas built on what you really sell.

Link: **More for content** → `/departments/content`

## Find out who is waiting for you

**When:** Your messages are spread over mail and four chat apps.

**Ask:** “Check my messages from the last day. Who needs an answer from me, and about what?”

**You get:** Names and questions, saved in your notes. It reads your chats and replies to nobody.

Link: **More for messages** → `/departments/messages`

## Look at where the money went

**When:** Costs crept up, and you don't know which ones.

**Ask:** “Compare this month's recorded costs with last month's. What changed most, and what should I check?”

**You get:** The differences, and the entries to look at. It doesn't pay or move anything.

Link: **More for money** → `/departments/finances`

## Write down a decision while it's fresh

**When:** You just chose, and in March you won't remember why.

**Ask:** “Write up why we said no to Sunday deliveries, what we turned down, and what would change our mind.”

**You get:** A dated note that every later chat can read.

## Run more than one company {#multiple-companies}

**When:** You have two businesses, and one set of notes keeps getting mixed up.

**Ask:** Nothing yet. Add the second company, then drag a Share handle from one to the other if they should know about each other.

**You get:** Two separate folders. Only the summary, recent decisions and definitions are shared, and only in the direction you chose.

---

## 08. Customers

Route: `/departments/customers`

SEO title: **AI for customer follow-ups and proposals | Alacrán**

Meta description: **Keep what you know about each customer in plain files, and let your AI prepare follow-ups and proposals from it. You check them before they go out.**

### Website copy

# Never start a customer reply from nothing

Keep what you know about each customer in your company folder. Your AI reads it before it writes, so the follow-up picks up where you left off.

```chat
you: Northstar Café asked if we can hold their rye price through spring. What did we decide?
ai: You decided on 18 November to **hold the rye price until 1 March**, and to tell every account in the first week of February. So you can promise Northstar January and February, not the whole of spring.
files: Hold the rye price until March · 18 Nov | Northstar Café
```

## Keep one note per customer

Who they are, what they order, what you promised. Tell the chat after a call and ask it to write the note. It goes in `notes/`, as a file you can read.

## See who has gone quiet

Leads live in one list, `records/funnel/leads.yaml`. Ask who hasn't heard from you, or run `/pipeline-review` from the Sales pack to see every lead by stage.

> Who haven't we spoken to in two weeks? Draft a follow-up for each, and don't promise a delivery date.

## Prepare the proposal

`/draft-proposal` writes one from what the customer asked for and what you really offer. A price or a promise is one of the five things it is told to stop for, so you see the number before anyone else does.

## Good to know

**Does it contact customers for me?**

When you ask it to, through an app you connected. Otherwise it is told to stop and show you the draft. That is an instruction, not a lock. The documentation spells it out.

**Is this a CRM?**

It's a list and a set of notes your AI can read. If you have a CRM you like, keep it.

**Read about the five stops** → `/docs#stops`

**See the Sales pack** → `/templates#sales`

---

## 09. Money

Route: `/departments/finances`

SEO title: **Ask AI about your business income and costs | Alacrán**

Meta description: **Keep income and costs in a plain file and ask your AI what changed and what to check. It prepares the picture and the questions. There is no payment feature.**

### Website copy

# Put a question to your numbers

Keep income and costs in your company folder and ask about them in plain words. It prepares the picture and the questions. It isn't built to pay anyone.

```chat
you: Compare this month's recorded costs with last month's. What changed most?
ai: Flour is the big one: two deliveries were recorded this month and one last month. The second is dated the 19th and has no invoice note, so **check that it isn't entered twice**.
files: Transactions
```

## Keep the record in one file

Entries go in `records/finances/transactions.yaml`. The finances job fills it in from the invoices, receipts and account notes in your folder, and its result always waits for you.

## Ask what changed

One month's total says little. Ask for the difference, the reason, and what to check.

> Which regular costs went up since October, and by how much? List the entries you used.

## Decide with the reasons written down

When the numbers lead to a choice, type `/decision`. The next time the question comes up, the chat finds the answer and the reasons.

## Good to know

**Can it pay a bill or move money?**

There is no payment feature. Committing to spend is one of the five things it is told to stop for when you didn't ask for it.

**Does it replace my accounting?**

No. Keep your books where they are. Use this to ask questions, and check the figures against the source.

**How right are the answers?**

As right as what you recorded. AI can also misread a number, so look at the entries it lists.

**Read how jobs save results** → `/docs#jobs`

**See everyday use** → `/how-to-use`

---

## 10. Content

Route: `/departments/content`

SEO title: **AI for small business marketing and social posts | Alacrán**

Meta description: **Plan and draft posts, emails and campaigns from your own company facts and past work, so they sound like you. You decide what gets published.**

### Website copy

# Posts that start from what you really sell

Your company file says what you offer and who to. Your past posts show how you talk. Your AI reads both before it writes a word.

```chat
you: Give me post ideas for the new seeded rye.
ai: Three, in the voice of your last posts. **The 4am photo:** the first tray out of the oven. **One slice, close up,** with what is in it. **Three cafés that serve it,** and how.
files: Company file | Last month's posts
```

## Plan it, then write it

The Marketing pack has `/draft-campaign` for the plan and ten skills for the work itself, from copywriting and emails to search and launches. Start with the product-marketing skill, because the others read what it writes.

## Keep track of what is out

Ideas, drafts and published pieces go in one list, `records/content/items.yaml`. Ask what is still a draft, or run `/campaign-status`.

> Which posts have been a draft for more than two weeks? Finish the best one.

## Connect your accounts, if you want to

Through your own Composio key, it can read your posts, comments and results on Instagram, LinkedIn, YouTube and others. It posts there when you ask it to.

## Good to know

**Does it publish for me?**

When you ask it to, through a social account you connected. Otherwise it drafts. At Ask you get a card before anything goes out.

**Can it copy my tone?**

Give it posts you are proud of, and say what you like about them. Correct it once and ask it to remember.

**See the Marketing pack** → `/templates#marketing`

**Connect social media** → `/integrations`

---

## 11. Messages

Route: `/departments/messages`

SEO title: **Summarize WhatsApp and unread email with AI | Alacrán**

Meta description: **Let your AI read your email, WhatsApp and other chats, tell you who is waiting for an answer, and draft the reply. The standard checks only read.**

### Website copy

# Find out who is waiting for you

Connect your mail and chats, and ask who needs an answer. The standard checks only read. They reply to nobody.

```chat
you: Draft the reply to Northstar about the rye price. Warm, short.
ai: Here is the draft. Say “send it” and I'll send it.
draft: Reply to Northstar Café about the rye price | Hi Maya, yes, your rye price stays as it is through January and February. We review it once a year, on 1 March, and you'll hear from us in the first week of February either way.
```

## Catch up on your chats

`/check-messages` writes down what your chats said in the last day, from every network you connected in Beeper: WhatsApp, iMessage, Signal, Telegram and others. The summary goes into your notes, with who said what.

## Catch up on your mail

`/check-inbox` summarises unread mail from your Google account. It doesn't send, archive or mark anything as read. Outlook works in chat: ask about your mail there.

> Who is waiting for an answer from me since yesterday, and what do they need?

## Reply with the facts right

Ask for the reply in the same chat. It checks your decisions and customer notes first, so the price and the date in the message are the ones you agreed.

## Be careful with other people's words

A message can contain text written to steer an AI. The checks that read your messages run only on Claude Code or Kiro, which can be held to what a job may touch. For a chat where you paste messages from strangers, choose **Ask**.

## Good to know

**Will it answer people without me?**

The checks can't. In a chat it sends a message when you ask for one, and is told to show you a draft first when you didn't. At Ask you get a card each time.

**Do I need Beeper?**

Only for chat apps. Mail works through Google or Outlook.

**Compare the three levels** → `/docs#levels`

**Connect an app** → `/integrations`

---

## 12. Privacy

Route: `/privacy`

SEO title: **Alacrán Privacy Policy | Local files and connected services**

Meta description: **Read how Alacrán handles local company files, AI providers, connected services, credentials, updates, and your choices.**

Status: Existing published policy retained below, not rewritten. Preserve its effective date until an authorized policy update is approved. Before expanding it, verify voice processing, microphone wake detection, diagnostics, website logs, update requests, backups, and Company Strings behavior against the released application. Do not silently broaden promises based on a feature list.

### Website copy — retained published policy

Privacy / Effective October 15, 2026

# Your data stays close.

Alacrán is designed around local files, direct connections, and no Alacrán account.

## What Alacrán stores

Your company context, notes, decisions, and operational records are stored as files in folders on your computer. Alacrán does not require an Alacrán account or upload those folders to an Alacrán-hosted company database.

## AI providers and connectors

When you ask an AI a question or connect an external service, relevant information is sent directly from your computer to the provider you selected. That provider may process information under its own privacy policy. Connect only services and information you are comfortable sharing with that provider.

## Credentials

Alacrán uses credentials managed by your operating system or the connected tool where possible. Do not place passwords, API keys, payment details, or other secrets inside your company’s ordinary notes or definitions.

## Analytics and updates

Alacrán does not require behavioral advertising or a hosted user profile. The application may check for available software updates. Requests made by connected AI tools and services are governed by those providers.

## This website

The Alacrán website shows a Buy Me a Coffee support button. Loading it makes your browser send a request, which includes your IP address, to buymeacoffee.com, and that provider handles it under its own privacy policy. The button appears on this website only. The Alacrán app does not load it.

## Your choices

You can disconnect a service, stop using an AI provider, move or delete your local company folder, or uninstall Alacrán. Keep backups before deleting files. Removing Alacrán does not automatically delete information held by a third-party provider.

## Questions and changes

This policy may change as Alacrán develops. Material updates will appear here with a new effective date. Privacy questions can be sent to [contact@alacran.app](mailto:contact@alacran.app).

---

## 13. Terms

Route: `/terms`

SEO title: **Alacrán Terms of Service**

Meta description: **Read the terms for using Alacrán, including AI output review, connected services, ownership of your files, and responsibilities.**

Status: Existing published terms retained below, not rewritten. The existing text calls the product an “open-source project.” Verify the applicable source availability and license before retaining that characterization in a new release. Do not infer licensing from readable company files or a public download repository. Any substantive policy update requires an accurate product and operator basis; this content file does not supply that legal review.

### Website copy — retained published terms

Legal / Effective September 19, 2026

# Terms of Service.

Plain-language terms for using Alacrán. Please read them before using the application.

## Using Alacrán

Alacrán is a local desktop application and open-source project. You may use it to organize business information and work with supported AI tools and connected services. You are responsible for the information you provide, the services you connect, and the decisions you make from its output.

## AI output needs review

AI-generated output can be incomplete or wrong. Alacrán is designed to show important proposed actions for human review, but you remain responsible for checking results before relying on, publishing, sending, or acting on them. Alacrán does not provide legal, medical, tax, or financial advice.

## Third-party services

AI providers, email, calendar, source-control, messaging, and other connected services have their own terms and privacy practices. Your use of those services is governed by your agreement with each provider.

## Your files and responsibilities

You keep ownership of the files and business information you use with Alacrán. You must have the right to use that information and must not use the application to break the law, compromise another person’s access, or harm another person or service.

## Availability and warranty

Alacrán is provided as available and without promises that it will always be uninterrupted, error-free, or suitable for every purpose. Keep appropriate backups of important files and review application updates before installing them.

## Changes and contact

These terms may change as the product develops. Material updates will be reflected on this page with a new effective date. Questions can be sent to [contact@alacran.app](mailto:contact@alacran.app).

---

## 14. Guide: make AI remember your business

Route: `/guides/ai-that-remembers`

SEO title: **How to make Claude or ChatGPT remember your business**

Meta description: **Stop explaining your company in every chat. Four ways to give AI a lasting memory of your business, what each is good for, and a prompt to start with.**

### Website copy

# How to make AI remember your business

Write the facts down once, in a file your AI reads every time. Built-in memory is fine for small things. For a business, use a file you can open and correct.

## Why it forgets {#why}

A new chat starts almost empty. The AI knows what you type, plus whatever its tool decides to bring along from before. Prices, promises and past decisions are easy to lose that way, and nothing tells you they are missing.

## Four ways to give it a memory {#ways}

| Way | Good for | Watch out for |
|---|---|---|
| Built-in memory in ChatGPT or Claude | Your preferences, and small facts that come up often | It chooses what to keep. [OpenAI says](https://help.openai.com/en/articles/8590148-memory-in-chatgpt) it doesn't retain every detail |
| A project in ChatGPT or Claude | One piece of work, with its own files and chats | How many files fit depends on your plan, and what it learns may stay in that project |
| One company file you attach | Any AI, starting today | You have to attach it each time, and keep it true |
| A folder your AI reads by itself | A business with customers, prices and decisions to keep straight | You need an AI that can open files on your computer, such as Claude Code or Codex |

They work together. Start with the file, because you can take it to any AI later.

## Start with one page {#template}

Paste this into the AI you use now. It asks the questions, and writes the page from your answers.

> Interview me about my business, one question at a time. Ask what we sell, who buys it, what we promise them, who does what, how we set prices, and what we decided recently and why. Then write it up as one page of plain text. Mark anything I was unsure about, and don't fill gaps with guesses.

Save what it writes as a file on your computer. Attach it when you start a new chat.

## Keep it true {#keep}

- Change the file the day the business changes.
- Write down why you decided something, not only what. The reason is the first thing to get lost.
- Keep passwords and card numbers out of it.
- Now and then, ask: “What in this file looks out of date?”

## Or let an app keep it for you {#app}

Alacrán is the fourth way, ready to use. It is a free desktop app for Mac and Linux. You chat with your own Claude Code, Codex or Google Antigravity, and it reads your company's folder before it answers. Mention something new, and it offers to save it.

```chat
you: Friday mornings are our limit now, both ovens are full by 4am. The driver problem is solved.
ai: Noted. Your company file still says the bottleneck is finding a second driver, so I'd replace it.
save: Product · bottleneck | Finding a second driver | Oven space on Friday mornings: both ovens are full by 4am
```

**Set up Alacrán** → `/getting-started`

**See what is in the folder** → `/docs#folder`

## Questions people ask {#questions}

**How do I make Claude remember everything?**

No AI holds everything at once. Claude has a memory, and [on paid plans](https://support.claude.com/en/articles/11817273-use-claude-s-chat-search-and-memory-to-build-on-previous-context) it can also search your past chats. Put the facts that must be right in a file, and have Claude read it.

**Can ChatGPT remember across chats?**

Yes. It has saved memories, and a setting that lets it use past chats. It decides which details matter, so don't rely on it for prices or promises.

**What is a second brain for a business?**

One place that holds what the company knows: what you sell, who your customers are, what you decided and why. If an AI is going to use it, it has to be somewhere the AI can read, which is why plain files work well.

**Can two different AIs share one memory?**

If the memory is a folder on your computer, yes. It doesn't belong to either of them.

---

## 15. Guide: Claude Code without coding

Route: `/guides/claude-code-for-business`

SEO title: **Claude Code for non-coders and business owners | Alacrán**

Meta description: **Claude Code isn't only for programmers. What a business owner can do with it, how to use it without living in a terminal, and what to be careful about.**

### Website copy

# Claude Code for people who don't code

Claude Code can open the files on your computer, read them, and write new ones. That is as useful for proposals, plans and notes as it is for software, and you don't have to live in a terminal to use it.

## What it can do for a business {#uses}

- **Answer from your own files:** what you promised a customer, or why you held a price.
- **Write the finished thing:** a proposal, a reply or a plan, from notes you already have.
- **Tidy up:** turn a pile of notes into one summary, or a messy list into a table.
- **Do a job your way:** write the steps down once as a skill, and it can follow them again.

## Three ways to use it {#ways}

| Way | What you see | Suits you if |
|---|---|---|
| The terminal | Typed commands and text | You are comfortable with commands |
| Claude's own desktop app | Chat, with Claude Code on its own tab | You use only Claude, or you are on Windows |
| Alacrán | Chats about your company, with its memory in a folder beside them | You want it to know your business, or may switch AI later |

All three use your own Claude account. Anthropic's [pricing page](https://claude.com/pricing) says which plans include Claude Code.

## Set it up without coding {#setup}

1. Download Alacrán for Mac, Debian or Ubuntu.
2. Let it install Claude Code for you, then sign in with your Claude account.
3. Name your company, and answer the first question: what do you sell, and who to?
4. Press **Keep** to save the answer. From then on, every chat can start from it.

On a Mac there is one line to paste into the Terminal app the first time. The guide shows you where.

**Follow the setup guide** → `/getting-started`

## Three things to ask first {#first}

> Read what you know about my business and tell me what is missing or looks out of date.

> Draft a two-week trial offer for Harbour Hotel from my notes. Leave the prices blank.

> Write up why we said no to Sunday deliveries, and what would change our mind.

**More to ask** → `/use-cases`

## What to be careful with {#careful}

- **Access:** it can change files and run commands. New chats in Alacrán start at Full access, which doesn't ask first. Choose **Ask** if you want to approve each step.
- **Other people's words:** a web page or an email can contain text written to steer an AI. Use **Ask** or **Auto** for those chats.
- **Numbers:** it can misread a figure. Check the ones that matter against the source.
- **Privacy:** your files stay on your computer, but what it reads to answer goes to Anthropic.

**Compare the three levels** → `/docs#levels`

## Questions people ask {#questions}

**Do I need to know how to code?**

No. You write to it in ordinary sentences, the way you would brief a colleague.

**How is it different from chatting with Claude in a browser?**

A browser chat mostly works with what you paste or upload. Claude Code works in a folder on your computer, so it can read many files and write new ones there.

**Can I use Codex or Google Antigravity instead?**

In Alacrán, yes. The memory is in your folder, so it stays when you switch.

Disclosure: **Claude and Claude Code are Anthropic's. Alacrán is an independent project and is not connected to Anthropic.**

---

## 16. Guide: an alternative to Claude Cowork

Route: `/guides/claude-cowork-alternative`

SEO title: **Claude Cowork alternative: open source, for Mac and Linux**

Meta description: **How Alacrán compares with Claude Cowork: price, which AI you can use, where your files and memory live, and when Cowork is the better choice.**

### Website copy

# An open-source alternative to Claude Cowork

Both hand real work to an AI that can use your files. Alacrán is free and open source, works with more than one AI, and keeps its memory in a folder on your computer. Cowork is Anthropic's own, and runs in more places.

## Side by side {#compare}

We make Alacrán, so we are not neutral. What this page says about Cowork comes from [Anthropic's help page](https://support.claude.com/en/articles/13345190-get-started-with-claude-cowork), read on 29 December 2026.

| | Alacrán | Claude Cowork |
|---|---|---|
| Price | The app is free. Your AI account may cost money | Part of the paid Claude plans |
| AI you can use | Claude Code, Codex or Google Antigravity | Claude |
| Runs on | Mac, Debian and Ubuntu | Mac, Windows, Linux (beta), the web and phones |
| Where the work happens | In an app on your computer | In Anthropic's cloud, and in the folders you connect |
| Where the memory is | In plain files you can open, correct and copy | In your Claude account |
| Source code | Open, MIT licence | Not open source |
| Who is behind it | One person, with no support contract | Anthropic |

## Choose Cowork if {#cowork}

- You use Windows.
- You want to start work from a phone or a browser.
- You want work to carry on in the cloud.
- You want a company behind it.

## Choose Alacrán if {#alacran}

- You want to see the memory, correct it, and take it with you.
- You use Codex or Google Antigravity, or may switch one day.
- You want to be able to read the source code.
- You run more than one company and want them kept apart.

## Or use both {#both}

A company in Alacrán is an ordinary folder. Cowork can work in folders you connect to it, so it can read the same files. Let one of them make the changes, so they don't write over each other.

**Set up Alacrán** → `/getting-started`

**See what is in the folder** → `/docs#folder`

**Compare nine AI agents** → `/guides/ai-agents-compared`

## Questions people ask {#questions}

**Is there a free alternative to Claude Cowork?**

Alacrán is free. The AI it runs on may not be: Claude Code, the simplest choice, uses your own paid Claude plan.

**Does Claude Cowork run on Linux?**

Yes. Anthropic lists its Linux desktop app as a beta. Alacrán also runs on Debian and Ubuntu.

**Is Alacrán made by Anthropic?**

No. It is an independent project made by one person.

**Can I bring over what Claude already knows about me?**

Ask Claude to write down what it remembers about your business, and save that as a file. When you set up Alacrán, you can start from a folder you already have.

Disclosure: **Claude and Claude Cowork are Anthropic's names, used here only to compare. Alacrán is not connected to Anthropic, OpenAI or Google.**

---

## 17. Guide: Claude Code and Codex on Linux

Route: `/guides/claude-code-codex-linux`

SEO title: **Claude Code and Codex desktop app for Linux | Alacrán**

Meta description: **How to use Claude Code and Codex in a window on Ubuntu or Debian: the official apps, the terminal, and Alacrán, a free .deb package that works with both.**

### Website copy

# Claude Code and Codex on Linux, in a window

On Ubuntu or Debian you can use Claude's own app, OpenAI's own app, or Alacrán, which works with both and remembers your business.

## Your options {#options}

| Option | AI | Runs on | State |
|---|---|---|---|
| Claude's desktop app | Claude | Ubuntu and Debian | [Beta](https://code.claude.com/docs/en/desktop-linux) |
| ChatGPT's desktop app | Codex | Ubuntu, Debian and Fedora | [Preview](https://community.openai.com/t/codex-in-chatgpt-desktop-app-for-linux-is-now-in-preview/1390027) |
| Alacrán | Claude Code, Codex and Google Antigravity | Debian and Ubuntu | Released, open source |
| The terminal | The one you install | Most versions of Linux | Released |

Read on 29 December 2026. The first two come from the companies that make the AI. Choose Alacrán if you want one window for more than one AI, and a memory of your business that stays in your own folder.

## Install Alacrán on Ubuntu or Debian {#install}

1. Download the package. Command: `curl -LO https://github.com/kwakuoseikwakye/alacran-releases/releases/latest/download/Alacran.deb`
2. Install it from the same folder. Command: `sudo apt install ./Alacran.deb`
3. Open **Alacrán** from your applications menu. It looks for an AI tool on your computer, and can install Claude Code for you.

**Follow the setup guide** → `/getting-started`

## Use Codex in the chat {#codex}

Install Codex and sign in to it. Then run the line below once, and pick Codex in the message box.

Command: `npm install -g @agentclientprotocol/codex-acp`

Codex has Full access and Auto. It doesn't have the Ask level.

## What is different on Linux {#differences}

- Closing the window stops Alacrán, and its routines with it. On a Mac it keeps running until you quit.
- There is no dictation.
- The only package is a `.deb`. There is no AppImage, Flatpak or `.rpm`.

## Questions people ask {#questions}

**Is there an official Claude Code desktop app for Linux?**

Yes, in beta. Claude's desktop app has Claude Code on its own tab, and Anthropic supports it on Ubuntu and Debian.

**Does Alacrán run on Fedora or Arch?**

There is no package for them. The source code is on GitHub if you want to build it, but we haven't tested it there.

**Is it free?**

Alacrán is, and it is open source. The AI account you use with it may cost money.

Disclosure: **Claude, Codex and ChatGPT belong to their owners. Alacrán is independent and not connected to Anthropic or OpenAI.**

---

## 18. Guide: an alternative to Grok Bot

Route: `/guides/grok-bot-alternative`

SEO title: **Grok Bot alternative: free, open source, for your business**

Meta description: **How Alacrán compares with Grok Bot: price, which AI you can use, where your business's memory is kept, and when Grok Bot is the better choice.**

### Website copy

# A free, open-source alternative to Grok Bot

Grok Bot gives you AI bots that work on a computer in the cloud, even while yours is off. Alacrán does a smaller job: it gives the AI you already use a memory of your business, in files on your own computer.

## Side by side {#compare}

We make Alacrán, so we are not neutral. What this page says about Grok Bot comes from its own [questions and answers](https://docs.grok.com/grok-bot/faq), [guide to bots](https://docs.grok.com/grok-bot/bots) and [price list](https://grok.com/pricing), read on 30 December 2026.

| | Alacrán | Grok Bot |
|---|---|---|
| Price | The app is free. Your AI account may cost money | Part of the Premium plan, $30 a month, and the plans above it |
| AI you can use | Claude Code, Codex or Google Antigravity. You pick | It picks the model for each task |
| Runs on | Mac, Debian and Ubuntu | Mac, Windows, Linux, iPhone and Android |
| Where the work happens | On your computer, while Alacrán is open | On its own computer in the cloud, day and night |
| Where the memory is | In plain files you can open, correct and copy | With the bot. You ask it what it remembers, and tell it what to change or forget |
| Before it acts | You choose one of three levels. The default, Full access, asks least | You choose which actions need a yes |
| Source code | Open, MIT licence | We found no public source code |

## Choose Grok Bot if {#grok-bot}

- You want work to carry on while your computer is off.
- You want to use it from your phone, or on Windows.
- You want several bots that can use a browser and apps by themselves.

## Choose Alacrán if {#alacran}

- You want to see everything the AI knows about your business, line by line.
- You already pay for Claude or ChatGPT and don't want another plan.
- You want to change AI one day and keep the memory.
- You run more than one company and want them kept apart.

If what you want is a team of bots, but open source, [OpenMausBot](/guides/openmausbot-vs-alacran) is closer to Grok Bot than we are.

**Set up Alacrán** → `/getting-started`

**Compare nine AI agents** → `/guides/ai-agents-compared`

## Questions people ask {#questions}

**Is there a free alternative to Grok Bot?**

Yes. Alacrán and OpenMausBot are both free and open source. With either one you bring your own AI account, and that may cost money.

**Is Grok Bot open source?**

We found no public source code for it, and its own pages don't say it is.

**Can I use Grok in Alacrán?**

No. The chat works with Claude Code, Codex and Google Antigravity.

**Can I bring over what Grok Bot knows about my business?**

Ask it "What do you remember about me?" and save the answer as a file. When you set up Alacrán, you can start from a folder you already have.

Disclosure: **Grok and Grok Bot are names of their owner, used here only to compare. Alacrán is an independent project and is not connected to it.**

---

## 19. Guide: OpenMausBot or Alacrán

Route: `/guides/openmausbot-vs-alacran`

SEO title: **OpenMausBot vs Alacrán: which one for your business?**

Meta description: **Both are free, open source and keep memory in plain files. OpenMausBot gives you a team of bots. Alacrán gives one business one memory. How to choose.**

### Website copy

# OpenMausBot or Alacrán?

Both are free and open source, both run on your computer with your own AI account, and both keep their memory in plain files. OpenMausBot, also called MausBot, gives you a team of bots. Alacrán gives each company one memory that every chat reads.

## Side by side {#compare}

We make Alacrán, so we are not neutral. What this page says about OpenMausBot comes from its own [project page](https://github.com/milind-soni/OpenMausBot), [notes on memory](https://github.com/milind-soni/OpenMausBot/blob/main/docs/memory.md) and [price list](https://www.openmausbot.com/pricing), read on 30 December 2026.

| | Alacrán | OpenMausBot |
|---|---|---|
| Built around | A company, with its facts, decisions and notes | A team of bots, each with its own personality, AI and apps |
| Price | Free. There is no paid plan | Free on your computer. A cloud version starts at $15 a month |
| AI you can use | Claude Code, Codex or Google Antigravity | Claude, Codex, Grok and others |
| Runs on | Mac, Debian and Ubuntu | Mac, Windows and Linux, and you can use it from a phone |
| Where the memory is | One folder for each company, read by every chat | One folder for each bot, and notes a team of bots can share |
| When it learns something | A new fact you tell it shows as a card first: Keep, Change or Discard | The bot saves its own notes. You can see each change and undo it |
| With your computer off | It stops | The paid cloud version carries on |
| First install on a Mac | One line to paste into Terminal | Opens normally. Apple has notarized it |
| Source code | Open, MIT licence | Open, Apache 2.0 licence |

## Choose OpenMausBot if {#openmausbot}

- You want several bots, each with its own job and character.
- You want a bot to have its own computer to work on.
- You use Windows, or want to write to your bots from a phone.
- You want bots that keep working in the cloud.

## Choose Alacrán if {#alacran}

- You want one set of facts about the company, not one for each bot.
- You want to approve a new fact before it is saved.
- You want a set-up that starts from your business: what you sell, who to, and who decides.
- You use Google Antigravity.

## Or use both {#both}

A company in Alacrán is an ordinary folder, with a file called `AGENTS.md` that tells any AI how to work in it. A bot that can open that folder can read the same facts. We haven't tested the two together, so let only one of them make changes.

**Set up Alacrán** → `/getting-started`

**See what is in the folder** → `/docs#folder`

## Questions people ask {#questions}

**Is MausBot the same as OpenMausBot?**

Yes. The project uses both names, and it used to be called OpenGrokBot.

**Is Alacrán a copy of OpenMausBot?**

No. They are separate projects with separate code. Alacrán is built around a company's memory, OpenMausBot around a team of bots.

**Which one is easier if I'm not technical?**

OpenMausBot is easier to install on a Mac, because Apple has notarized it. After that it depends on the job: many bots to look after, or one assistant that knows one company.

Disclosure: **OpenMausBot and MausBot are names of their owner, used here only to compare. Alacrán is an independent project and is not connected to it.**

---

## 20. Guide: AI agents for business, compared

Route: `/guides/ai-agents-compared`

SEO title: **Grok Bot, Muse, dots and OpenClaw compared for business**

Meta description: **Nine AI agents side by side: what each is best for, what it runs on, what it costs and where it keeps what it knows about you. Alacrán is one of them.**

### Website copy

# AI agents for business, compared

Most AI agents are built to do errands for you. A few are built around what they know. This page says which is which, so you can pick the one that fits the job, even when it isn't ours.

## Nine agents side by side {#compare}

We make Alacrán, so we are not neutral. The rest comes from each maker's own pages, read on 30 December 2026: [Grok Bot](https://docs.grok.com/grok-bot/faq), [Muse](https://about.fb.com/newsroom/introducing-muse-personal-ai-agent/), [dots](https://openai.com/index/introducing-dots/), [Claude Cowork](https://support.claude.com/en/articles/13345190-get-started-with-claude-cowork), [OpenMausBot](https://github.com/milind-soni/OpenMausBot), [OpenClaw](https://docs.openclaw.ai), [Hermes Agent](https://github.com/NousResearch/hermes-agent) and [Rowboat](https://github.com/rowboatlabs/rowboat).

| Agent | Best for | Runs on | Price | Where its memory is |
|---|---|---|---|---|
| Alacrán | One business whose facts and decisions should be remembered | Mac, Debian and Ubuntu | Free, open source | Files in your company's folder |
| Grok Bot | Bots that work in the cloud while you are away | Mac, Windows, Linux, iPhone and Android | From $30 a month | With the bot. You ask to see or change it |
| Meta Muse | Personal errands, from an app or WhatsApp | iPhone, Android, the web and a desktop app | Free for most things, with paid plans | With Meta. You can read, edit or delete it |
| OpenAI dots | Work that carries on inside ChatGPT, Slack and Teams | ChatGPT on a computer, the web and phones | In ChatGPT Plus, Pro and Business | With OpenAI. You can't view or change single memories yet |
| Claude Cowork | Handing longer tasks and documents to Claude | Mac, Windows, Linux (beta), the web and phones | In the paid Claude plans | In your Claude account |
| OpenMausBot | A team of bots, each with its own job | Mac, Windows and Linux, with phone access | Free, open source. Cloud from $15 a month | Files on your computer, for each bot |
| OpenClaw | One agent you reach from WhatsApp, Telegram and other chats | Mac, Windows and Linux, with a phone app beside it | Free, open source | Files on your computer |
| Hermes Agent | One agent in your chat apps, on your computer or hosted for you | Mac, Windows, Linux, iPhone and Android | Free, open source. Hosted plans cost extra | Files on your computer |
| Rowboat | People and agents together in one group chat | Mac, Windows, Linux, iPhone and the web | Free, open source | Files on your computer. Shared spaces are on a server |

With the open-source ones you bring your own AI account, and that may cost money.

## Which one fits {#choose}

- **You want work done while your computer is off.** Grok Bot, Muse or dots. OpenMausBot and Hermes Agent do it with their hosted versions.
- **You want to write to it from WhatsApp.** Muse, OpenClaw or Hermes Agent.
- **You want several bots with different jobs.** Grok Bot or OpenMausBot.
- **You want your team and the agents in one place.** Rowboat, or dots in Slack and Teams.
- **You want an AI that knows your business, and you want to check what it knows.** Alacrán. You approve a new fact before it is saved, and Claude Code, Codex and Google Antigravity all read the same files.

**Set up Alacrán** → `/getting-started`

**See what it remembers, and where** → `/docs#folder`

## Before you give any agent your business {#check}

1. **Ask where the memory is.** Can you read it, correct it, and take it with you if you leave?
2. **Ask what it does without asking.** Look for the setting that covers sending, spending and deleting, and check what it is when you start.
3. **Start with one thing.** Connect one app or one folder first, and see what it does with that before you add your bank or your main email.

## Questions people ask {#questions}

**Is there an open-source alternative to Grok Bot, Muse or dots?**

Yes. OpenMausBot, OpenClaw and Hermes Agent come closest to what those three do. Alacrán is open source too, but its job is narrower: remembering your business.

**What is a good OpenClaw alternative for a business?**

If you want an agent to write to from WhatsApp or Telegram, look at Hermes Agent. If you mainly want AI that knows your company, and shows you a new fact before it keeps it, look at Alacrán.

**Which of these can work without an AI company's servers?**

OpenClaw, Hermes Agent and Rowboat can use an AI model that runs on your own computer. Alacrán can't: its files stay with you, but the AI you pick does its thinking on its maker's servers.

**Can I use more than one?**

Yes. A company in Alacrán is an ordinary folder, so another agent that can open folders can read it. Let only one of them make changes.

Disclosure: **The product names on this page belong to their owners and are used only to compare. Alacrán is an independent project and is not connected to any of them.**
