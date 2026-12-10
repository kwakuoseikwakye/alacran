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
- The version (`Alacrán → the version in the update banner`, or the commit
  SHA if you built from source) and your OS.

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
  benign; defeating either one alone is a finding. That includes a link
  inside the company folder: Add company memory, and using an existing folder
  as a company, refuse before writing anything when a file they would add sits
  behind a link that leads out of the folder, a dangling one included.
- **Argument injection.** Every Server Action parameter is a public,
  attacker-controllable HTTP input. Anything that reaches an argv token,
  a shell, or a git ref without shape validation is a finding — a real one of
  these shipped and was fixed in v6.
- **Escaping a spawned agent's scope.** Spawned agent sessions are confined
  with `--allowedTools Read,Grep,Glob,Edit(<one directory>)` plus, where
  needed, narrowly pattern-matched `Bash(...)`. A way to make a session write
  outside its declared output directory, or run a command outside its
  allowlist, is a finding.
- **Committing to the wrong place.** Writes go through single-file-scoped
  commits into a specific company's own repository. Anything that causes a
  commit in a different repository, or sweeps unrelated files into one, is a
  finding.
- **A skill landing without Approve.** A skill drafted in chat reaching a
  company without Approve, or with content other than what the card showed,
  is a finding.
- **Anything that transmits user data off the machine** beyond the three
  documented cases (prompts to the configured AI CLI, an anonymous version
  check, an explicit Back up to your own private repo) and the one opt-in
  voice case below.

Explicitly **not** vulnerabilities:

- Another local process on the same machine reading the app's data directory
  or talking to `127.0.0.1`. Local processes running as you are already inside
  the trust boundary.
- The agent CLI doing something you asked it to do, within its granted scope.
  Alacrán shows you the diff before anything is committed; approving a bad
  diff is a user decision, not a bypass.
- macOS Gatekeeper warnings from unnotarized builds. Known, documented, and
  tracked in the README.
- Findings from automated scanners with no demonstrated impact.

## Voice

Dictation (Mac app only) runs on-device through Apple's speech recognition in a
small helper app; the helper requires on-device recognition and refuses to run
otherwise, so no audio leaves the Mac. The Web Speech API is never used, since
it streams audio to Google. Reading replies aloud is off by default and uses
the Mac's own voice. Only if you choose ElevenLabs and save **your own key**
is the reply text (never audio, never your files) sent to ElevenLabs. The key
is stored in `voice.json` on your computer (mode 0600), used only by the local
server, and never sent to the page.

## Connected tools and Composio

Tools only ever talk to the services you connected, from the AI on your
machine. Nothing goes to Alacrán or any server of ours. **Composio is the one
exception you can opt into:** it is off by default and makes no request until
you save your own key and switch it on; then the apps you connect there send
their data through Composio, under your account. Disconnecting asks Composio
to revoke the app's credentials.

- **The key** lives in `~/.alacran/composio.json`, mode 0600, beside the
  ElevenLabs key in `voice.json`. There is no keychain in 1.0.0. It is written
  and read only by the local server, never shown back, and never put in an
  agent's arguments, environment or tool config (a company whose assistant
  runs on Codex can still read it from disk; see below). Every Claude Code chat is denied reading both files (and their
  temporary copies) and the per-run temp directory; a Kiro chat's agent file
  lists the same paths, plus Alacrán's chat and tool-action records, as
  denied reads.
- **The relay.** Reading through Composio goes via a local endpoint on
  `127.0.0.1` only (other Hosts refused), POST only, with a per-run random
  pass that is revoked when the run ends. It lists and runs only the granted
  read tools, rechecks read-only on every call, and caps sizes.
- **Fail-closed reads.** A tool counts as readable only if it is on the app's
  read-only list (or Composio flags it read-only and nothing else); unknown is
  a write. Every Claude Code chat runs with `--restricted`, so a settings file
  cannot widen what the agent may call and its file tools stay inside the
  company folder.
- **Writes** are only drafted in chat. They run after you press Approve, one
  call each, with the arguments shown to you (including the warning that they
  contain text from outside), and a second press does nothing.
- **Skills drafted in chat** are held in Alacrán's own data as a pending
  action until you press Approve; nothing is written to the company before
  then, and Not now writes nothing. Alacrán writes the skill's frontmatter
  itself (the AI's is dropped), accepts Markdown files only, at most 6 files
  and 32,000 bytes, and refuses a draft holding credential-looking text or
  invisible or control characters. All of it is checked again when you
  approve, under the company's lock, and the card warns when the chat held
  text from outside the company.

A company whose assistant runs on Codex can read any file you can read on this
Mac, including Alacrán's saved keys. Use Claude Code or Kiro for companies whose
chats contain messages from outside.

## What Alacrán never does

It never proxies a request to a model provider and never holds an OAuth
credential. The only secrets it stores are the optional ElevenLabs key and the optional
Composio key above, each in a 0600 file on your computer.
Every other external service is reached through a CLI **you** installed and
authenticated yourself. If you find code doing otherwise, that itself is the
bug — report it.
