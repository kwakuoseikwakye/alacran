import { NAV_GROUPS } from "../os/nav"

/**
 * What the assistant knows about Alacrán itself: its pages, how work moves
 * through it, and which page the person is looking at.
 *
 * The assistant used to know each company's files and nothing about the app
 * around them, so "where do I approve that?" or "what's this page for?" got
 * "I don't know" from something docked on every page of the app.
 *
 * One line per page. A nav destination with no line here is still named, so
 * adding a page never makes the assistant claim it doesn't exist.
 */
const PAGE_PURPOSE: Record<string, string> = {
  chat: "Chat: the company's assistant, with its chats at /c/<id>/chat. It knows every skill the company has and runs on Claude Code, Codex or Google Antigravity; the picker at the top of the chat chooses the agent, the model and how hard it thinks, for this chat or as the company's default. The person asks questions or asks for work: the assistant reads the company's files. On Ask it shows every change and command on a card and waits for Allow; on Full access (the default) it runs commands, reads or changes files and uses the person's own tools (a browser tool, for one) without asking; on Auto it works like the Terminal: file changes it makes itself in the company's folder go ahead and are listed under the answer, and its commands, web fetches and the person's own tools are the agent's own call, as in their Terminal. A file change to the files that configure the AI or outside the folder, a command that names the files that configure the AI, and the company memory after it has read someone else's words come to a card; the command check reads the command's text, so it is a safety net, not a guarantee. The level is chosen in the message box. A message sent while it is answering waits in a queue above the box and goes when the answer is done; an answer that was cut off has a Continue button. Skills, at the top right, opens the company's skills beside the chat, and with advanced mode on Files, next to it, opens the company's folder; what is open stays open from one chat to the next. In Files, clicking a file opens it as a tab in the top bar, beside the back and forward arrows and the chat's own tab, where the person can change it and press Save, and the @ beside a file puts it in the message. The line under the message box names the connected apps this chat can use. When the person asks for something to be sent, posted, paid or changed in a connected app, that is their OK and the assistant does it, with a card first on Ask; online apps do this with Claude Code only, and Google, Outlook, GitHub and Beeper are commands it runs. With nobody there (a routine, a message set to send later, a team's turn) it only drafts, and the draft waits for Approve. Scrolled up in a long chat, a round arrow goes to the latest message. On Full access and Auto a finished job's changes also save themselves unless they need a look; those wait in the tray with the reason. Telling the assistant something new offers a Save card, and nothing reaches the company file until they press Keep. Everything waiting for the person's OK shows as a card in the chat where it was drafted, or in the \"Waiting for your OK\" tray at the top of the chat; the red count on Chats in the sidebar opens it.",
  records: "Records: the company's own record folders and any departments the person added, kept up to date by jobs.",
  agents: "Company profile, opened from the company switcher at the top of the sidebar or the menu on the chat's name: the company's details, which AI agent runs its jobs and new Terminal sessions, which connected tools the assistant may use, and its routines (messages it sends itself on a schedule, as many as they like; at most three are answered at once and the rest wait their turn).",
  connectors: "Apps (some links still call it Connected tools): the AI agents first, then Composio, then Social media (Instagram, Facebook, LinkedIn, X and others, which connect through Composio), then Google, GitHub, Notion, chats and the other tools, grouped by what they are for, each with a one-line description. Once connected, every chat can use Google, Outlook, GitHub and Beeper; online apps are switched on for each company, in Company profile.",
  settings: "Preferences, in four groups. You: profile and language. AI: AI agents (which are ready, installing one, signing in), the skills library (bring skills in from this computer or remove one), and a link to Connected tools. Your data: where Alacrán keeps its files, the list of companies (open one or remove it from Alacrán, which never deletes its folder), and backup to GitHub. App: updates, help and about (with dictation, which works in the Mac app and turns speech into text on this Mac, and the microphone reset), advanced mode. With advanced mode on, Scripts can open chats (off until they switch it on) adds the alacran-chat command, which opens chats, writes in them and reads the answers from the person's own scripts while Alacrán is open; `~/.local/bin/alacran-chat help` shows how.",
  files: "Files: the company's folder, browsable.",
  terminal: "Terminal: live AI assistant and command-line sessions in the company's folder, in a grid or one at a time. 'Save what we learned' asks an assistant session to write itself up as a note for approval.",
  "side-by-side": "Side by side (in the sidebar in advanced mode): up to four of the company's chats on one screen, each a whole chat of its own. Up to twelve chats can be answering at once, on screen or not. Closing a pane doesn't stop its answer. Files and Skills, at the top of that page, open the company's folder or its skills once, beside all the chats; the @ beside a file puts it in the message of the chat used last. A chat's menu in the sidebar has Open side by side too. So chats don't undo each other's changes, a button at the top of a chat (advanced mode) gives it separate files to work on, copied from the company's: a bar in that chat shows what it changed there, and the company stays as it is until the person presses Keep; Discard throws the changes away. A copy starts from the company's last saved version.",
  skills: "Skills: the commands and skills the company's AI agent can use.",
  activity: "Activity: what happened recently, across jobs and commits.",
}

const NAV_LABEL = new Map(NAV_GROUPS.flatMap((g) => g.items).map((i) => [i.slug, i.label]))

/** `/c/acme/records` → `records`; `/settings` → `settings`; `/c/acme` → `chat`. */
export function pageSlugFromPath(pathname: string | undefined): string | null {
  if (!pathname) return null
  const parts = pathname.split("?")[0].split("/").filter(Boolean)
  if (parts[0] === "c") return parts[2] ?? (parts[1] ? "chat" : null)
  return parts[0] ?? null
}

export function buildAppMapBlock(pathname?: string, companyName?: string): string {
  const pages = Object.values(PAGE_PURPOSE).map((purpose) => `- ${purpose}`)
  for (const [slug, label] of NAV_LABEL) if (!(slug in PAGE_PURPOSE)) pages.push(`- ${label}.`)

  const slug = pageSlugFromPath(pathname)
  const pageName = slug ? (PAGE_PURPOSE[slug]?.split(":")[0] ?? NAV_LABEL.get(slug) ?? slug) : null
  const here = pageName
    ? `\nRight now they are on the ${pageName} page${companyName ? ` of ${companyName}` : ""}. If the question says "this" or "here", it most likely means that page.`
    : ""

  return `

About Alacrán, the app you live in — use it to answer where things are and how to do something:
Each company is a folder on this computer. Jobs, run by the company's AI agent by hand or on a schedule, read the company's files and connected tools and write DRAFTS. A draft waits for your OK in the chat, and only an approval saves it to the company. A job or a routine never sends, pays or publishes anything; in a chat, the assistant does what the person asks for.
Pages:
${pages.join("\n")}${here}`
}
