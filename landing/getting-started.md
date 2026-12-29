# Set up Alacrán

Install it, connect your AI, name your company, and get a first answer about your own business.

[**Mac**

Apple Silicon

.dmg](https://github.com/kwakuoseikwakye/alacran-releases/releases/latest/download/Alacran-arm64.dmg) [**Mac**

Intel

.dmg](https://github.com/kwakuoseikwakye/alacran-releases/releases/latest/download/Alacran-x64.dmg) [**Linux**

Debian or Ubuntu

.deb](https://github.com/kwakuoseikwakye/alacran-releases/releases/latest/download/Alacran.deb)

## Before you start

### A Mac, or a Debian or Ubuntu computer

There are two Mac downloads. Step 1 shows you which one is yours.

### Git

It keeps the history of each company folder. If your Mac doesn't have it, open the Terminal app and run the line below.

`xcode-select --install`

### An AI account

Claude Code is the simplest choice: Alacrán can install it for you, and you sign in with your own paid Claude plan. Codex and Google Antigravity can chat in Alacrán too. The app is free; what your AI costs is between you and that company.

## 1. Install and open Alacrán

**On a Mac:** Do these five things in order.

Find your chip. Click the Apple menu, then **About This Mac**. “Chip: Apple M1” or newer means Apple Silicon. “Processor: Intel” means Intel.

Press **Download Alacrán** and pick the file for your chip.

Open the downloaded `.dmg` and drag Alacrán into Applications.

Open Terminal (press Cmd+Space, type Terminal, press Return). Paste the line below and press Return.

`xattr -cr "/Applications/Alacran.app"`

Open Alacrán from your Applications folder.

**Why step 4 exists:** Apple hasn't notarized Alacrán, because that needs a paid Apple Developer account. Until you run that line once, your Mac may say “Alacrán is damaged and can’t be opened”. It isn't damaged. The line clears the flag your browser put on this one download. Use it only on the app you downloaded from this site or the official releases page. Updates from inside the app don't need it.

**On Debian or Ubuntu:** Open Terminal, go to the folder with the download (usually Downloads) and run the line below. Use it only on the file you downloaded from this site or the official releases page. Then open Alacrán from your applications menu.

`sudo apt install ./Alacran.deb`

You will see The “Welcome to Alacrán” screen, with three steps across the top: Your AI, Your company, Your first chat.

## 2. Connect your AI

Alacrán looks for an AI tool that is already on your computer. If yours says **Ready**, press **Next**.

If you don't have one, Alacrán can install Claude Code for you. Sign in with your Claude account, come back, and press **Check again**.

You will see Your AI tool in the list, marked Ready.

## 3. Name your company

Type its name and, if you like, pick what kind of business it is. Press **Create company**. Alacrán makes a private folder for it on your computer.

Already have one? Choose **Use a folder you already have**, or **Restore from GitHub** if you backed one up.

You will see Your company's name on the card, and then its first chat.

## 4. Answer the first question

The chat asks what you sell, and who to. Answer in your own words. It then offers to save what you said:

- **Keep** saves it to your company file.

- **Change** lets you correct the wording first.

- **Discard** saves nothing.

You will see A Save card under the answer. Nothing goes into your company file until you press Keep.

## 5. Ask it something real

Try one of these, or type `/` to see the commands it already knows.

> What do you know about us so far, and what is missing?

> Draft a short introduction to my business. Mark anything I should confirm.

You will see An answer based on what you saved, with the files it used listed underneath.

## 6. Choose how much it does alone

New chats start at **Full access**, which means it can run commands and change files without asking you. If you would rather approve each step, press **Full access** in the message box and choose **Ask**. You can set that for one chat or for the whole company.

You will see The level's name in the message box, next to the AI you picked.

[Compare the three levels](https://www.alacran.app/docs#levels)

## If something goes wrong

### My Mac says the app is damaged

Go back to step 1 and run the line in number 4. It isn't damaged.

### No AI is marked Ready

Finish signing in to it, then press **Check again**.

### An answer stopped halfway

Press **Continue** and it picks up where it stopped.

### A routine didn't run

Routines run only while Alacrán is open. One that is more than 3 hours late is skipped for that day.

### I closed the window. Is it still working?

On a Mac, yes, until you choose Quit. On Linux, closing the window stops it.

## Where to go next

[Everyday use](https://www.alacran.app/how-to-use) [Pick a starter pack](https://www.alacran.app/templates) [Connect an app](https://www.alacran.app/integrations)

## Explain your business one last time.

Download it, name your company, and answer the first question: what do you sell, and who to?

[**Mac**

Apple Silicon

.dmg](https://github.com/kwakuoseikwakye/alacran-releases/releases/latest/download/Alacran-arm64.dmg) [**Mac**

Intel

.dmg](https://github.com/kwakuoseikwakye/alacran-releases/releases/latest/download/Alacran-x64.dmg) [**Linux**

Debian or Ubuntu

.deb](https://github.com/kwakuoseikwakye/alacran-releases/releases/latest/download/Alacran.deb) [Read the setup guide](https://www.alacran.app/getting-started)

Source: https://www.alacran.app/getting-started
