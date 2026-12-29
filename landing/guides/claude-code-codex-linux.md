# Claude Code and Codex on Linux, in a window

On Ubuntu or Debian you can use Claude's own app, OpenAI's own app, or Alacrán, which works with both and remembers your business.

## Your options

| Option | AI | Runs on | State |
| --- | --- | --- | --- |
| Claude's desktop app | Claude | Ubuntu and Debian | [Beta](https://code.claude.com/docs/en/desktop-linux) |
| ChatGPT's desktop app | Codex | Ubuntu, Debian and Fedora | [Preview](https://community.openai.com/t/codex-in-chatgpt-desktop-app-for-linux-is-now-in-preview/1390027) |
| Alacrán | Claude Code, Codex and Google Antigravity | Debian and Ubuntu | Released, open source |
| The terminal | The one you install | Most versions of Linux | Released |

Read on 29 December 2026. The first two come from the companies that make the AI. Choose Alacrán if you want one window for more than one AI, and a memory of your business that stays in your own folder.

## Install Alacrán on Ubuntu or Debian

Download the package.

`curl -LO https://github.com/kwakuoseikwakye/alacran-releases/releases/latest/download/Alacran.deb`

Install it from the same folder.

`sudo apt install ./Alacran.deb`

Open **Alacrán** from your applications menu. It looks for an AI tool on your computer, and can install Claude Code for you.

[Follow the setup guide](https://www.alacran.app/getting-started)

## Use Codex in the chat

Install Codex and sign in to it. Then run the line below once, and pick Codex in the message box.

`npm install -g @agentclientprotocol/codex-acp`

Codex has Full access and Auto. It doesn't have the Ask level.

## What is different on Linux

- Closing the window stops Alacrán, and its routines with it. On a Mac it keeps running until you quit.

- There is no dictation.

- The only package is a `.deb`. There is no AppImage, Flatpak or `.rpm`.

## Questions people ask

### Is there an official Claude Code desktop app for Linux?

Yes, in beta. Claude's desktop app has Claude Code on its own tab, and Anthropic supports it on Ubuntu and Debian.

### Does Alacrán run on Fedora or Arch?

There is no package for them. The source code is on GitHub if you want to build it, but we haven't tested it there.

### Is it free?

Alacrán is, and it is open source. The AI account you use with it may cost money.

Claude, Codex and ChatGPT belong to their owners. Alacrán is independent and not connected to Anthropic or OpenAI.

## Explain your business one last time.

Download it, name your company, and answer the first question: what do you sell, and who to?

[**Mac**

Apple Silicon

.dmg](https://github.com/kwakuoseikwakye/alacran-releases/releases/latest/download/Alacran-arm64.dmg) [**Mac**

Intel

.dmg](https://github.com/kwakuoseikwakye/alacran-releases/releases/latest/download/Alacran-x64.dmg) [**Linux**

Debian or Ubuntu

.deb](https://github.com/kwakuoseikwakye/alacran-releases/releases/latest/download/Alacran.deb) [Read the setup guide](https://www.alacran.app/getting-started)

Source: https://www.alacran.app/guides/claude-code-codex-linux
