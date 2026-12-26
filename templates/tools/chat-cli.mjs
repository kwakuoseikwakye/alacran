// alacran-chat: open and read Alacrán chats from a script or a terminal.
//
// One plain Node file with no dependencies. It talks only to the Alacrán app on this computer, and only while the
// person has "Scripts can open chats" on (Preferences, Advanced): that switch writes the owner-only file this reads
// the app's address and key from. The key is sent to 127.0.0.1 and nowhere else, and is never printed.

import { readFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { parseArgs } from "node:util"

export const HELP = `alacran-chat: open and read Alacrán chats from a script. Alacrán has to be open.

  alacran-chat companies                          the companies, one per line: id, name
  alacran-chat chats <company>                    its chats, newest first: id, working or idle, title
  alacran-chat new <company> "message"            open a chat; prints the chat's id
  alacran-chat send <company> <chat> "message"    write in a chat; it queues if the chat is busy
  alacran-chat read <company> <chat>              what was said

Use - as the message to read it from a pipe.

  --wait               wait, then print the answer instead of the chat's id
  --timeout <minutes>  how long --wait waits (60)
  --name "Title"       name the new chat
  --copy               the new chat works in its own copy of the company's files
  --json               print the app's whole answer as JSON

Several at once: run "new" several times without --wait. Anything that needs your OK waits in the chat.
Ends with 0 when it worked, 1 when it didn't, 2 when the command was wrong.`

/** Each command's words after its name. */
const WORDS = { companies: [], chats: ["company"], new: ["company", "text"], send: ["company", "chat", "text"], read: ["company", "chat"] }
const POLL_MS = 2000

const fail = (err, code = 1) => ({ err, code })
/** What an assistant wrote goes to a terminal: no control codes, only its lines and tabs. */
const plain = (s) => String(s ?? "").replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, "")
const oneLine = (s) => plain(s).replace(/\s+/g, " ").trim()

const defaults = {
  fetch: (...a) => fetch(...a),
  readKeyFile: () => readFile(process.env.ALACRAN_SCRIPT_KEY_FILE || path.join(os.homedir(), ".alacran", "script-key.json"), "utf-8"),
  readStdin: async () => {
    let text = ""
    for await (const chunk of process.stdin.setEncoding("utf-8")) text += chunk
    return text
  },
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  say: (line) => process.stderr.write(`${line}\n`),
  now: () => Date.now(),
}

/** One call to the app: its answer, or a sentence saying why there is none. */
async function ask(ctx, body) {
  let url
  let key
  try {
    ;({ url, key } = JSON.parse(await ctx.readKeyFile()))
  } catch {
    return { problem: 'Scripts can\'t open chats yet. In Alacrán, open Preferences, then Advanced, and turn on "Scripts can open chats".' }
  }
  const local = URL.canParse(url) ? new URL(url) : null
  if (local?.protocol !== "http:" || local.hostname !== "127.0.0.1") return { problem: "The saved address isn't this computer, so nothing was sent. Turn \"Scripts can open chats\" off and on again." }
  let res
  try {
    res = await ctx.fetch(local.href, { method: "POST", redirect: "error", headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` }, body: JSON.stringify(body) })
  } catch {
    return { problem: "Alacrán isn't open, or it is still starting. Open it, then try again." }
  }
  const answer = await res.json().catch(() => null)
  if (res.ok && answer?.ok) return { answer }
  if (res.status === 401) return { problem: 'Alacrán didn\'t accept the key. Turn "Scripts can open chats" off and on again, in Preferences, Advanced.' }
  return { problem: answer?.message || "Alacrán didn't understand that. It may need an update." }
}

/** `{ out }` for the screen or `{ err }` for its error side, and the code to end with. Never throws for a wrong command. */
export async function run(argv, over = {}) {
  const ctx = { ...defaults, ...over }
  let flags
  let words
  try {
    ;({ values: flags, positionals: words } = parseArgs({
      args: argv,
      allowPositionals: true,
      options: { name: { type: "string" }, copy: { type: "boolean" }, wait: { type: "boolean" }, timeout: { type: "string" }, json: { type: "boolean" }, help: { type: "boolean", short: "h" } },
    }))
  } catch (error) {
    return fail(`${error.message}\nRun alacran-chat help to see what it can do.`, 2)
  }
  const [action = "help", ...rest] = words
  if (flags.help || action === "help") return { out: HELP, code: 0 }
  const names = Object.hasOwn(WORDS, action) ? WORDS[action] : null
  if (!names) return fail(`There's no "${action}" command. Run alacran-chat help to see what it can do.`, 2)
  if (rest.length !== names.length) return fail(`Use it like this: ${["alacran-chat", action, ...names.map((n) => (n === "text" ? '"message"' : `<${n}>`))].join(" ")}\nPut a message with spaces in quotes.`, 2)
  const minutes = flags.timeout === undefined ? 60 : Number(flags.timeout)
  if (!(minutes > 0)) return fail("--timeout is a number of minutes, like --timeout 10.", 2)

  const call = { action, ...Object.fromEntries(names.map((n, i) => [n, rest[i]])) }
  if (call.text === "-") call.text = (await ctx.readStdin()).trimEnd()
  if (action === "new") Object.assign(call, flags.name === undefined ? {} : { name: flags.name }, flags.copy ? { copy: true } : {})

  const first = await ask(ctx, call)
  if (first.problem) return fail(first.problem)
  let answer = first.answer
  if (answer.note) ctx.say(answer.note)

  if (flags.wait && (action === "new" || action === "send")) {
    const { chat, turn } = answer
    ctx.say(`Chat ${chat}`)
    const until = ctx.now() + minutes * 60_000
    let told = false
    while (["working", "waiting", "queued"].includes(answer.state)) {
      if (answer.state === "waiting" && !told) ctx.say("It needs your OK. Open the chat in Alacrán.")
      told ||= answer.state === "waiting"
      if (ctx.now() > until) return fail(`No answer after ${minutes} minutes. Chat ${chat} goes on in Alacrán.`)
      await ctx.sleep(POLL_MS)
      const next = await ask(ctx, { action: "read", company: call.company, chat, turn })
      if (next.problem) return fail(next.problem)
      answer = next.answer
    }
    const code = answer.state === "finished" ? 0 : 1
    if (flags.json) return { out: JSON.stringify(answer, null, 2), code }
    return code === 0 ? { out: plain(answer.answer), code } : fail(plain(answer.message))
  }

  if (flags.json) return { out: JSON.stringify(answer, null, 2), code: 0 }
  if (action === "companies") return { out: answer.companies.map((c) => `${c.id}\t${oneLine(c.name)}`).join("\n"), code: 0 }
  if (action === "chats") return { out: answer.chats.map((c) => `${c.chat}\t${c.working ? "working" : "idle"}\t${oneLine(c.title)}`).join("\n"), code: 0 }
  if (action === "read") return { out: answer.messages.map((m) => `${m.from}: ${plain(m.text)}`).join("\n\n"), code: 0 }
  return { out: answer.chat, code: 0 }
}

// Run as a program, but not when imported by a test.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { out, err, code } = await run(process.argv.slice(2))
  if (out !== undefined) process.stdout.write(`${out}\n`)
  if (err) process.stderr.write(`${err}\n`)
  process.exitCode = code
}
