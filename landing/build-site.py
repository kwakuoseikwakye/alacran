#!/usr/bin/env python3
"""Build every page of the site from ../docs/website-copy.md.

The copy document is the single source of truth for the words. Only the text
under each page's "### Website copy" heading is published; implementation
notes, release checks and the editorial introduction stay in the document and
never reach HTML. The copy file lives outside landing/ on purpose, because
everything in landing/ is served publicly.

Edit the copy, then run:
    python3 build-site.py && python3 build-md.py
"""
from __future__ import annotations

import html
import json
import pathlib
import re

HERE = pathlib.Path(__file__).parent
SRC = HERE.parent / "docs" / "website-copy.md"
SITE = "https://www.alacran.app"
DL = "https://github.com/kwakuoseikwakye/alacran-releases/releases/latest/download/"
DOWNLOADS = [
    ("Alacran-arm64.dmg", "Mac", "Apple Silicon"),
    ("Alacran-x64.dmg", "Mac", "Intel"),
    ("Alacran.deb", "Linux", "Debian or Ubuntu"),
]
NAV = [("/#day", "What it does"), ("/use-cases", "Use cases"), ("/templates", "Starter packs"), ("/integrations", "Apps")]
GUIDES = [("/getting-started", "Get started", "Install it and get a first answer"),
          ("/how-to-use", "Everyday use", "The habits that make it useful"),
          ("/docs", "Documentation", "What is kept where, and who may do what")]
DOWNLOAD_LABEL = "Download Alacrán"
SAMPLE = "Example company"
# Real captures of Alacrán 1.16 with a made-up company: name -> alt text. screens/<name>.webp is the
# desktop crop; screens/<name>-m.webp, where it exists, is the same moment captured at phone width.
SHOTS = {
    "ask": "A chat in Alacrán. Asked what was decided about the rye price, it answers with the date and the decision, and lists the two files it read.",
    "gate": "A chat in Alacrán that stopped with a finished reply to a customer. The draft is open, with the buttons Not now and Approve.",
    "routines": "The Routines card in Company profile, with two routines: Plan the week, Monday at 7:30, and Standing orders to confirm, weekdays at 14:00.",
    "companies": "The All companies page with a card for each company, its latest chats, and a Share handle at the bottom left.",
    "keep": "A Save card under an answer. The old fact is crossed out, the new one is below it, with the buttons Keep, Change and Discard.",
    "welcome-ai": "The Welcome to Alacrán screen. Claude Code and Codex CLI are both marked Ready, with a Next button.",
    "welcome-company": "The second setup screen asks what your company is called and what kind of business it is.",
    "files": "The Files panel beside a chat, showing the company's folder with two decision notes open in the tree.",
    "skills": "The Skills panel beside a chat, listing the company's skills with a button to add a new one.",
    "side-by-side": "Two chats side by side. One waits for approval of a reply, the other waits for a fact to be kept.",
}
DAY_SHOTS = ["ask", "gate", "routines", "companies"]  # one per item of the home page's Day section, in order
# Screenshots placed at the end of a section: (route, section heading) -> shot.
SECTION_SHOTS = {
    ("/getting-started", "2. Connect your AI"): "welcome-ai",
    ("/getting-started", "3. Name your company"): "welcome-company",
    ("/getting-started", "4. Answer the first question"): "keep",
    ("/how-to-use", "Hand over real work"): "gate",
    ("/how-to-use", "Ask the same thing every week"): "routines",
    ("/docs", "The company folder"): "files",
    ("/docs", "Skills and starter packs"): "skills",
    ("/docs", "Sharing between companies"): "companies",
    ("/docs", "Advanced mode"): "side-by-side",
}
# Real vendor marks only, from brands.js (never redrawn). Displayed name -> sprite key.
# A name with no mark there (Canva, LinkedIn) gets a plain letter tile, never a drawn logo.
MARKS = {"Claude Code": "claude", "Codex": "codex", "Google Antigravity": "google-antigravity", "Kiro": "kiro",
         "Kimi Code": "kimi", "Google": "google", "Outlook": "outlook", "GitHub": "github", "Beeper": "beeper",
         "Figma": "figma", "Lovable": "lovable", "Docusign": "docusign", "Vercel": "vercel", "freee": "freee",
         "Instagram": "instagram", "Facebook": "facebook", "YouTube": "youtube", "TikTok": "tiktok",
         "Reddit": "reddit", "Pinterest": "pinterest", "Discord": "discord", "X": "x", "Threads": "threads"}
AGENTS = [("Claude Code", "Chat and Terminal"), ("Codex", "Chat and Terminal"), ("Google Antigravity", "Chat and Terminal"),
          ("Kiro", "Terminal"), ("Kimi Code", "Terminal")]
IDS = set(re.findall(r'id="([bcd]-[a-z0-9-]+)"', (HERE / "brands.js").read_text(encoding="utf-8")))
OG_IMAGE = f"{SITE}/og.png"
OG_ALT = "Alacrán: AI that remembers your business."


def e(s: str) -> str:
    return html.escape(s, quote=True)


def mark(key: str, v: str = "b") -> str:
    """A real vendor mark from the brands.js sprite. A bad key fails the build, not just a test."""
    if f"{v}-{key}" not in IDS:
        raise SystemExit(f"brands.js has no #{v}-{key}")
    return f'<svg class="bi" aria-hidden="true" focusable="false"><use href="#{v}-{key}"/></svg>'


def inl(s: str) -> str:
    s = html.escape(s, quote=False)
    s = re.sub(r"\*\*(.+?)\*\* → `([^`]+)`",
               lambda m: f'<a class="go" href="{m[2]}">{m[1]}<span aria-hidden="true">→</span></a>', s)
    s = re.sub(r"\[([^\]]+)\]\(([^)]+)\)", r'<a href="\2">\1</a>', s)
    s = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", s)
    s = re.sub(r"`([^`]+)`", r"<code>\1</code>", s)
    # Drawn by CSS from data-c, so search engines, AI tools and screen readers get the sentence without the crossed-out word.
    # One piece per letter, because it falls apart as the page scrolls.
    s = re.sub(r"~~(.+?)~~", lambda m: '<del aria-hidden="true">' + "".join(f'<i data-c="{c}"></i>' for c in m[1]) + "</del>", s)
    return s


# ---------------------------------------------------------------- parsing

def blocks(text: str) -> list[dict]:
    """Markdown lines -> a flat list of typed blocks."""
    out, para = [], []

    def flush():
        if para:
            out.append({"t": "p", "s": " ".join(para)})
            para.clear()

    fence = None
    for line in text.splitlines():
        s = line.rstrip()
        if s.startswith("```"):
            flush()
            fence = None if fence is not None else out.append({"t": s[3:], "lines": []}) or out[-1]["lines"]
            continue
        if fence is not None:
            if s:
                fence.append(s)
            continue
        if not s.strip() or s.strip() == "---":
            flush()
            continue
        if m := re.match(r"^(#{1,4}) (.+)$", s):
            flush()
            title, anchor = m[2], None
            if a := re.search(r"\s*\{#([\w-]+)\}$", title):
                anchor, title = a[1], title[:a.start()]
            if a := re.search(r" — `#([\w-]+)`$", title):
                anchor, title = a[1], title[:a.start()]
            out.append({"t": f"h{len(m[1])}", "s": title, "id": anchor})
        elif s.startswith("> "):
            flush()
            out.append({"t": "quote", "s": s[2:]})
        elif m := re.match(r"^- (.+)$", s):
            flush()
            if out and out[-1]["t"] == "ul":
                out[-1]["items"].append(m[1])
            else:
                out.append({"t": "ul", "items": [m[1]]})
        elif m := re.match(r"^\d+\. (.+)$", s):
            flush()
            if out and out[-1]["t"] == "ol":
                out[-1]["items"].append(m[1])
            else:
                out.append({"t": "ol", "items": [m[1]]})
        elif s.startswith("|"):
            flush()
            cells = [c.strip() for c in s.strip("|").split("|")]
            if all(re.fullmatch(r":?-+:?", c) for c in cells):
                continue
            if out and out[-1]["t"] == "table":
                out[-1]["rows"].append(cells)
            else:
                out.append({"t": "table", "rows": [cells]})
        else:
            para.append(s.strip())
    flush()
    return out


def read_pages(src: str) -> list[dict]:
    parts = re.split(r"^## (\d\d)\. (.+)$", src, flags=re.M)
    pages = []
    for i in range(1, len(parts), 3):
        body = parts[i + 2]
        pages.append({
            "name": parts[i + 1].strip(),
            "route": re.search(r"^Route: `([^`]+)`", body, re.M)[1],
            "title": re.search(r"^SEO title: \*\*(.+)\*\*", body, re.M)[1],
            "desc": re.search(r"^Meta description: \*\*(.+)\*\*", body, re.M)[1],
            "blocks": blocks(re.search(r"^### Website copy.*?$(.*?)(?=^### (?:Implementation notes|Release checks)|^## [^\n]*not website copy|\Z)", body, re.M | re.S)[1]),
        })
    return pages


# ---------------------------------------------------------------- pieces

BRAND = ('<a class="brand" href="/" aria-label="Alacrán home">'
         '<img src="/logo.png" width="32" height="33" alt=""><span>Alacrán</span></a>')
BMC = ('<script data-name="BMC-Widget" data-cfasync="false" src="https://cdnjs.buymeacoffee.com/1.0.0/widget.prod.min.js" '
       'data-id="alacran" data-description="Support me on Buy me a coffee!" data-message="" data-color="#FF5F5F" '
       'data-position="Right" data-x_margin="18" data-y_margin="18"></script>')
# The pages that answer what people type into a search box (the list is in docs/website-copy.md).
QUESTIONS = [("/guides/ai-that-remembers", "Make AI remember your business"),
             ("/guides/claude-code-for-business", "Claude Code without coding"),
             ("/guides/claude-cowork-alternative", "Claude Cowork alternative"),
             ("/guides/claude-code-codex-linux", "Claude Code and Codex on Linux"),
             ("/guides/grok-bot-alternative", "Grok Bot alternative"),
             ("/guides/openmausbot-vs-alacran", "OpenMausBot or Alacrán"),
             ("/guides/ai-agents-compared", "AI agents compared")]
SIDE = [("Guides", [("/getting-started", "Get started"), ("/how-to-use", "Everyday use"),
                    ("/docs", "Documentation"), ("/integrations", "Apps")]),
        ("By the work", [("/departments/customers", "Customers"), ("/departments/finances", "Money"),
                         ("/departments/content", "Content"), ("/departments/messages", "Messages")]),
        ("Ideas", [("/use-cases", "Use cases"), ("/templates", "Starter packs")]),
        ("Questions", QUESTIONS)]
LEGAL_SIDE = [("Legal", [("/privacy", "Privacy"), ("/terms", "Terms")])]
LEGAL = ("/privacy", "/terms")
LABELS = {href: label for _, links in SIDE + LEGAL_SIDE for href, label in links}
REPO = "https://github.com/kwakuoseikwakye/alacran"
CARET = '<svg class="caret" viewBox="0 0 10 6" aria-hidden="true"><path d="m1 1 4 4 4-4"/></svg>'
DOC = '<svg class="doc" viewBox="0 0 14 16" aria-hidden="true"><path d="M8.5 1H3a1.5 1.5 0 0 0-1.5 1.5v11A1.5 1.5 0 0 0 3 15h8a1.5 1.5 0 0 0 1.5-1.5V5zm0 0v4h4M4.5 8.5h5m-5 3h5"/></svg>'


FOOT = '<a class="menu-foot" href="/getting-started">Read the setup guide<span aria-hidden="true">→</span></a>'


def dl_items() -> str:
    """The three platform links and the setup-guide link: the one source for every download list on the site."""
    items = "".join(
        f'<a href="{DL}{f}" download><strong>{n}</strong><small>{d}</small><span class="tag">.{f.rsplit(".", 1)[1]}</span></a>'
        for f, n, d in DOWNLOADS)
    return items + FOOT


def dl_menu(cls: str = "") -> str:
    return (f'<details class="dl {cls}"><summary class="btn btn-primary" title="Choose Mac or Linux, then download Alacrán">{DOWNLOAD_LABEL}{CARET}</summary>'
            f'<div class="menu">{dl_items()}</div></details>')


def dl_tiles(guide: bool = True) -> str:
    items = dl_items()
    return f'<div class="dl-tiles">{items if guide else items[:items.index(FOOT)]}</div>'


def cur(href: str, route: str) -> str:
    return ' aria-current="page"' if href == route else ""


def nav(route: str) -> str:
    links = "".join(f'<a href="{h}"{cur(h, route)}>{label}</a>' for h, label in NAV)
    on = ' class="is-current"' if any(h == route for h, *_ in GUIDES) else ""
    guides = "".join(f'<a href="{h}"{cur(h, route)}><strong>{label}</strong><small>{d}</small></a>' for h, label, d in GUIDES)
    return f"""<header class="nav" id="top"><div class="wrap nav-in">
  {BRAND}
  <nav class="nav-links" id="navlinks" aria-label="Main navigation">{links}<details class="guides"><summary{on}>Guides{CARET}</summary><div class="menu">{guides}</div></details></nav>
  {dl_menu("dl-nav")}
  <button class="nav-toggle" type="button" aria-expanded="false" aria-controls="navlinks" aria-label="Menu" title="Open the menu"><span></span><span></span></button>
</div></header>"""


FOOTER = f"""<footer class="foot"><div class="wrap">
  <div class="foot-top">
    <div class="foot-brand">
      {BRAND}
      <p>AI that remembers your business, in a folder you own.</p>
    </div>
    <nav class="foot-cols" aria-label="Footer">
      <div class="foot-dl"><h2>Download</h2>{dl_items()}</div>
      <div><h2>Learn</h2><a href="/getting-started">Get started</a><a href="/how-to-use">Everyday use</a><a href="/docs">Documentation</a><a href="/use-cases">Use cases</a><a href="/templates">Starter packs</a><a href="/integrations">Apps</a></div>
      <div><h2>By the work</h2><a href="/departments/customers">Customers</a><a href="/departments/finances">Money</a><a href="/departments/content">Content</a><a href="/departments/messages">Messages</a></div>
      <div><h2>Questions</h2>{"".join(f'<a href="{h}">{label}</a>' for h, label in QUESTIONS)}</div>
      <div><h2>Alacrán</h2><a href="{REPO}" target="_blank" rel="noreferrer">GitHub</a><a href="mailto:contact@alacran.app">Contact</a><a href="https://www.buymeacoffee.com/alacran" target="_blank" rel="noreferrer">Buy me a coffee</a><a href="/privacy">Privacy</a><a href="/terms">Terms</a></div>
    </nav>
  </div>
  <p class="foot-base">Free and open source, for Mac and Linux. The AI and the services you connect may have their own costs.</p>
</div></footer>"""


def cta_row(s: str, tiles: bool = False) -> str | None:
    """A paragraph that is only buttons, '**A** · **B** → `/x`', becomes a button row."""
    parts = []
    for part in s.split(" · "):
        m = re.fullmatch(r"\*\*(.+?)\*\*(?: → `([^`]+)`)?", part.strip())
        if not m:
            return None
        if m[1] == DOWNLOAD_LABEL and not m[2]:
            parts.append(dl_tiles(guide=False) if tiles else dl_menu())
        elif m[2]:
            parts.append(f'<a class="btn btn-ghost" href="{m[2]}">{e(m[1])}</a>')
        else:
            return None
    return f'<div class="actions">{"".join(parts)}</div>'


LINK_END = r"\s*\*\*[^*]+\*\* → `[^`]+`$"  # the link that closes a short description


def lone_link(s: str) -> bool:
    return bool(re.fullmatch(r"(?:Link: )?\*\*(.+?)\*\* → `([^`]+)`", s))


def cmd_block(cmd: str) -> str:
    """A command with a Copy button; the guide and the Mac dialog share it so they cannot drift."""
    return (f'<div class="cmd"><code>{html.escape(cmd, quote=False)}</code>'
            f'<button type="button" class="btn" data-copy title="Copy this line, then paste it into Terminal">Copy command</button></div>')


def prompt(text: str, label: str = "") -> str:
    """Something to type into a chat, with a Copy button."""
    cap = f"<figcaption>{e(label)}</figcaption>" if label else ""
    return (f'<figure class="prompt">{cap}<blockquote><p>{inl(text.strip("“”"))}</p></blockquote>'
            f'<button type="button" class="btn" data-copy title="Copy this, then paste it into a chat">Copy</button></figure>')


LEVEL_DOT = [("Goes ahead", "go"), ("Clean ones", "go"), ("Told to", "told"), ("The AI tool", "told")]


def table(rows: list[list[str]]) -> str:
    """Three kinds: the levels table (home), a list of apps with their marks, and any other table.
    The roles are spelled out because phones restack the rows with `display`, which can cost a table its meaning."""
    top, body = rows[0], rows[1:]
    apps, levels = top[0] == "App", "Full access" in top
    trs = []
    for r in body:
        first = inl(r[0])
        if apps:
            icon = mark(MARKS[r[0]], "c") if r[0] in MARKS else f"<i>{e(r[0][0])}</i>"
            first = f'<span class="app-ic" aria-hidden="true">{icon}</span>{first}'
        cells = [f'<th scope="row" role="rowheader">{first}</th>']
        for name, c in zip(top[1:], r[1:]):
            dot = ""
            if levels:
                dot = f'<i class="dot {next((k for start, k in LEVEL_DOT if c.startswith(start)), "you")}" aria-hidden="true"></i>'
            cells.append(f'<td role="cell" data-label="{e(name)}">{dot}<span>{inl(c)}</span></td>')
        trs.append(f"<tr role=\"row\">{''.join(cells)}</tr>")
    th = "".join(f'<th scope="col" role="columnheader">{inl(c)}{" <em>Default</em>" if levels and c == "Full access" else ""}</th>' for c in top)
    kind = "apps" if apps else "levels" if levels else "stack" if len(top) > 2 else "pairs"
    return f'<div class="table-wrap"><table class="{kind}" role="table"><thead role="rowgroup"><tr role="row">{th}</tr></thead><tbody role="rowgroup">{"".join(trs)}</tbody></table></div>'


def step(x: str) -> str:
    """One numbered step. Its content is a single box, so the grid sees the number and one cell, never one cell per inline piece.
    '... Command: `x`' puts the Copy box inside the step it belongs to."""
    m = re.match(r"^(.*?) Command: `(.+)`$", x)
    return f"<li><div>{inl(m[1]) + cmd_block(m[2]) if m else inl(x)}</div></li>"


def bubbles(lines: list[str], live: bool = False) -> str:
    """The lines of a ```chat block, drawn like the app draws them. `live` gives the Save card real buttons (the home demo)."""
    out = []
    for line in lines:
        who, text = line.split(": ", 1)
        if who in ("you", "ai"):
            out.append(f'<p class="msg {who}"><span class="vh">{"You" if who == "you" else "Alacrán"}: </span>{inl(text)}</p>')
        elif who == "files":
            out.append('<p class="files"><span class="vh">Files it used: </span>' + '<span class="vh">, </span>'.join(f"<span>{DOC}{inl(f)}</span>" for f in text.split(" | ")) + "</p>")
        elif who == "save":
            label, old, new = text.split(" | ")
            row = ('<div class="btns"><button type="button" data-do="keep">Keep</button><button type="button" data-do="change">Change</button><button type="button" data-do="discard">Discard</button></div>'
                   if live else '<div class="btns" aria-hidden="true"><b>Keep</b><span>Change</span><span>Discard</span></div>')
            out.append(f'<div class="save"><p class="save-t">Save to your company file?</p><p class="save-l">{inl(label)}</p>'
                       f'<p class="save-old"><s>{inl(old)}</s></p><p class="save-new">{inl(new)}</p>{row}</div>')
        elif who == "draft":
            title, body = text.split(" | ")
            out.append(f'<div class="save"><p class="save-l">Stop at the gate · Publication</p><p class="save-t">{inl(title)}</p><p class="save-draft">{inl(body)}</p>'
                       '<div class="btns" aria-hidden="true"><span>Not now</span><b>Approve</b></div></div>')
        else:
            raise SystemExit(f"unknown chat line: {line}")
    return "".join(out)


def chat(lines: list[str]) -> str:
    return f'<figure class="chat"><div class="log">{bubbles(lines)}</div><figcaption>{SAMPLE}</figcaption></figure>'


def is_q(b: dict) -> bool:
    return b["t"] == "p" and re.fullmatch(r"\*\*[^*]+\?\*\*", b["s"]) is not None


def faq(bl: list[dict]) -> str:
    items: list = []
    for b in bl:
        if is_q(b):
            items.append((b["s"].strip("*"), []))
        elif items:
            items[-1][1].append(b)
    return '<div class="faq">' + "".join(
        f'<details><summary>{inl(q)}<span class="plus" aria-hidden="true"></span></summary><div class="faq-a">{render_flow(a)}</div></details>'
        for q, a in items) + "</div>"


def faq_ld(bl: list[dict]) -> list[dict]:
    """A page's questions and answers as schema.org data, from the same blocks that are drawn, so the two always match."""
    qa: list = []
    open_q = False
    for b in bl:
        if is_q(b):
            qa.append({"@type": "Question", "name": b["s"].strip("*"), "acceptedAnswer": {"@type": "Answer", "text": ""}})
            open_q = True
        elif b["t"] != "p" or lone_link(b["s"]) or b["s"].startswith("Disclosure"):
            open_q = False
        elif open_q:
            a = qa[-1]["acceptedAnswer"]
            a["text"] = (a["text"] + " " + plain(b["s"])).strip()
    return [{"@type": "FAQPage", "mainEntity": qa}] if qa else []


def lead_bold(b: dict):
    """'**A short sentence.** More text' -> (title, rest)."""
    m = re.fullmatch(r"\*\*([^*]+?[.?!])\*\* (.+)", b["s"]) if b["t"] == "p" else None
    return (m[1], m[2]) if m else None


def render_flow(bl: list[dict]) -> str:
    """Blocks -> HTML. A run of bold lead-ins becomes a two-column list; a run of questions becomes the FAQ."""
    out, i = [], 0
    while i < len(bl):
        b, t = bl[i], bl[i]["t"]
        if is_q(b):
            j = i
            while j < len(bl) and bl[j]["t"] == "p" and not lone_link(bl[j]["s"]) and not bl[j]["s"].startswith("Disclosure"):
                j += 1
            out.append(faq(bl[i:j]))
            i = j
            continue
        if lead_bold(b):
            rows = []
            while i < len(bl) and lead_bold(bl[i]):
                title, rest = lead_bold(bl[i])
                i += 1
                extra = ""
                if i < len(bl) and bl[i]["t"] == "p" and (m := re.match(r"^Command: `(.+)`$", bl[i]["s"])):
                    extra, i = cmd_block(m[1]), i + 1
                rows.append(f'<div><h3>{inl(title.rstrip("."))}</h3><div><p>{inl(rest)}</p>{extra}</div></div>')
            out.append(f'<div class="rows">{"".join(rows)}</div>')
            continue
        if t == "p" and lone_link(b["s"]):
            links = []
            while i < len(bl) and bl[i]["t"] == "p" and lone_link(bl[i]["s"]):
                links.append(bl[i]["s"].removeprefix("Link: "))
                i += 1
            out.append(f'<p class="more">{"".join(inl(x) for x in links)}</p>')
            continue
        if t == "p":
            s = b["s"]
            if row := cta_row(s):
                out.append(row)
            elif m := re.match(r"^Command: `(.+)`$", s):
                out.append(cmd_block(m[1]))
            elif m := re.match(r"^Disclosure: \*\*(.+)\*\*$", s):
                out.append(f'<p class="disclosure">{inl(m[1])}</p>')
            elif m := re.match(r"^\*\*You will see:\*\* (.+)$", s):
                out.append(f'<p class="see"><span>You will see</span> {inl(m[1])}</p>')
            else:
                out.append(f"<p>{inl(s)}</p>")
        elif t == "chat":
            out.append(chat(b["lines"]))
        elif t == "quote":
            out.append(prompt(b["s"]))
        elif t == "ul":
            out.append("<ul>" + "".join(f"<li>{inl(x)}</li>" for x in b["items"]) + "</ul>")
        elif t == "ol":
            out.append('<ol class="steps">' + "".join(step(x) for x in b["items"]) + "</ol>")
        elif t == "table":
            out.append(table(b["rows"]))
        elif t in ("h1", "h2", "h3", "h4"):
            out.append(f"<{t}>{inl(b['s'])}</{t}>")
        else:
            raise SystemExit(f"unknown block: {b}")
        i += 1
    return "\n".join(out)


def split(bl: list[dict], level: str):
    idx = [i for i, b in enumerate(bl) if b["t"] == level]
    pre = bl[:idx[0]] if idx else bl
    return pre, [(bl[i], bl[i + 1:(idx[k + 1] if k + 1 < len(idx) else len(bl))]) for k, i in enumerate(idx)]


# ---------------------------------------------------------------- screenshots

SCREENS = HERE / "screens"


def size(name: str) -> tuple[int, int]:
    from PIL import Image  # Pillow, which build-og.py already needs
    with Image.open(SCREENS / f"{name}.webp") as im:
        return im.size


def shot(name: str) -> str:
    """A capture on its panel. Never drawn larger than the app itself: captures are 2x, so half the pixel width is life size."""
    w, h = size(name)
    img = f'<img src="/screens/{name}.webp" width="{w}" height="{h}" alt="{e(SHOTS[name])}" loading="lazy">'
    if (SCREENS / f"{name}-m.webp").is_file():
        mw, mh = size(f"{name}-m")
        img = f'<picture><source media="(max-width: 720px)" srcset="/screens/{name}-m.webp" width="{mw}" height="{mh}">{img}</picture>'
    return f'<figure class="shot shot-{name}" style="--w:{w // 2}px"><div class="panel">{img}</div><figcaption>{SAMPLE}</figcaption></figure>'


# ---------------------------------------------------------------- home

# The made-up company's own files, as the app would keep them. Shown as they look in a text editor.
YAML_HEAD = """product:
  offerings:
    - name: Wholesale sourdough and rye
      promise: Delivered before 6:30, six mornings a week.
    - name: Weekend pastry box
      promise: Twelve pastries, chosen that week.
  value_flow:
    - step: Tasting, then a two-week trial order
    - step: Standing order, changed by message until noon"""
OLD, NEW = "Finding a second driver", "Oven space on Friday mornings: both ovens are full by 4am"
DEMO = ["you: Friday mornings are our limit now, both ovens are full by 4am. The driver problem is solved.",
        "ai: Noted. Your company file still says the bottleneck is finding a second driver, so I'd replace it.",
        f"save: Product · bottleneck | {OLD} | {NEW}"]
FILES = [
    ("Decisions", "docs/decisions/2026-11-18-hold-rye-price.md", "Why you chose what you chose", """# Hold the rye price until March

Flour went up, but the cafés budget by quarter. We hold the rye price until 1 March and tell every account in the first week of February.

## What we rejected

Raising it in December, in the busiest month."""),
    ("Customers", "notes/clients/northstar-cafe.md", "What you know about each one", """# Northstar Café

Standing order: 14 sourdough, 6 rye.
Asked for sliced rye on Saturdays."""),
    ("Company facts", "definitions/ontology/company.yaml", "What you sell, who to, who does what", """customer:
  segments:
    - name: Independent cafés
      job_to_be_done: Fresh bread on the counter before the first customer, without baking it themselves.
    - name: Small hotels
      job_to_be_done: A breakfast basket guests remember."""),
    ("Lists", "records/funnel/leads.yaml", "Leads, money, content, anything you track", """records:
  - id: harbour-hotel
    name: Harbour Hotel
    stage: qualified
    first_seen: 2026-12-10
    last_touch: 2026-12-19"""),
]


def paper(text: str) -> str:
    """A file as an editor shows it: one line per line, long ones wrap under their own indent."""
    out, prose = [], text.startswith("#")
    for line in text.split("\n"):
        pad = len(line) - len(line.lstrip(" "))
        body = html.escape(line.lstrip(" "), quote=False)
        if m := re.match(r"^(- )?([a-z_]+:)(.*)$", body):
            body = f"{m[1] or ''}<b>{m[2]}</b>{m[3]}"
        elif body.startswith("#"):
            body = f"<b>{body}</b>"
        out.append(f'<span class="ln">{body or "&nbsp;"}</span>' if prose else f'<span class="ln yaml" style="--pad:{pad}">{body}</span>')
    return "".join(out)


def hero(bl: list[dict]) -> str:
    h1 = next(b["s"] for b in bl if b["t"] == "h1")
    lede, row, fine = [b["s"] for b in bl if b["t"] == "p"]
    first, word, rest = re.fullmatch(r"(.*~~) (\w+) (.*)", h1).groups()
    return f"""<section class="hero"><div class="wrap">
<h1><span>{inl(first)}</span> <span><span class="gain" data-w="{word}"><b>{word}</b></span> {inl(rest)}</span></h1>
<div class="hero-row"><p class="lede">{inl(lede)}</p><div class="hero-act">{cta_row(row)}<p class="fine">{inl(fine)}</p></div></div>
<div class="demo" data-state="wait">
<div class="demo-chat"><div class="win win-chat" role="group" aria-label="Example chat in Alacrán">
<div class="win-bar"><img src="/logo.png" width="20" height="21" alt=""><b>Oven Street Bakery</b><span>{SAMPLE}</span></div>
<div class="log">{bubbles(DEMO, live=True)}<p class="done" role="status"></p></div>
<div class="ask" aria-hidden="true"><span>Message Assistant…</span><small>Full access</small><i></i></div>
</div><button class="demo-ctl" type="button" hidden>Pause</button></div>
<div class="win win-file" role="group" aria-label="Example company file">
<div class="win-bar"><code>definitions/ontology/company.yaml</code><span>On your computer</span></div>
<div class="paper">{paper(YAML_HEAD)}<span class="ln yaml fact" style="--pad:2"><b>bottleneck:</b> <span class="was">{OLD}</span><span class="now"></span></span></div>
<div class="hist"><p>Folder history</p><ul><li class="new"><b>Save to company file: Product · bottleneck</b><span>just now</span></li>
<li><b>Holiday orders: cut-off is noon on 23 December</b><span>22 Dec</span></li><li><b>Decision: hold the rye price until March</b><span>18 Nov</span></li></ul></div>
</div>
</div>
</div></section>"""


def gather(title: str, bl: list[dict]) -> str:
    """The scroll scene: one line per sentence, what the bakery knows, and the folder it goes into. Reads as a plain list without motion."""
    lines = " ".join(f"<span>{x}</span>" for x in re.split(r"(?<=\.) ", title.removeprefix("<h2>").removesuffix("</h2>")))
    notes = "".join(f"<li>{inl(x)}</li>" for x in next(b["items"] for b in bl if b["t"] == "ul"))
    return f"""<section class="gather"><div class="stage"><h2>{lines}</h2>
<div class="pile"><i class="back" aria-hidden="true"></i><ul>{notes}</ul><div class="front" aria-hidden="true"><code>oven-street-bakery</code></div></div>
<p class="cap">{SAMPLE}</p></div></section>"""


NOTAB = ' tabindex="-1"'


def memory(title: str, bl: list[dict]) -> str:
    tabs, panels = [], []
    for n, (name, path, why, text) in enumerate(FILES):
        on = n == 0
        tabs.append(f'<button type="button" role="tab" id="ft-{n}" aria-controls="fp-{n}" aria-selected="{str(on).lower()}"{"" if on else NOTAB}><strong>{name}</strong><small>{why}</small></button>')
        panels.append(f'<div role="tabpanel" id="fp-{n}" aria-labelledby="ft-{n}" tabindex="0"{"" if on else " hidden"}><div class="win win-file"><div class="win-bar"><code>{path}</code></div><div class="paper">{paper(text)}</div></div></div>')
    return f"""<section class="sec mist" id="memory"><div class="wrap mem">
<div class="mem-copy">{title}{render_flow(bl)}<div class="tabs" role="tablist" aria-orientation="vertical" aria-label="Example files">{"".join(tabs)}</div></div>
<div class="mem-files">{"".join(panels)}<p class="cap">{SAMPLE}</p></div>
</div></section>"""


def day(title: str, bl: list[dict]) -> str:
    _, items = split(bl, "h3")
    if len(items) != len(DAY_SHOTS):
        raise SystemExit("the Day section and DAY_SHOTS have different lengths")
    rows = "".join(f'<article class="day-row"><div class="day-copy"><h3>{inl(h["s"])}</h3>{render_flow(b)}</div>{shot(name)}</article>'
                   for (h, b), name in zip(items, DAY_SHOTS))
    return f'<section class="sec day" id="day"><div class="wrap">{title}{rows}</div></section>'


def more(title: str, bl: list[dict]) -> str:
    items = "".join(f'<div><h3>{inl(t.rstrip("."))}</h3><p>{inl(rest)}</p></div>' for t, rest in map(lead_bold, bl))
    return f'<section class="sec" id="more"><div class="wrap">{title}<div class="index">{items}</div></div></section>'


def agents(title: str, bl: list[dict]) -> str:
    items = "".join(f'<li>{mark(MARKS[n], "c")}<b>{n}</b><span>{where}</span></li>' for n, where in AGENTS)
    return f'<section class="sec mist" id="ai"><div class="wrap ai">{title}{render_flow(bl)}<ul class="agents">{items}</ul></div></section>'


def cta_section(bl: list[dict]) -> str:
    # The scorpion sits in its own clipping box, first, so it paints behind the words.
    return (f'<section class="cta"><div class="cta-art" aria-hidden="true"><img src="/logo.png" width="600" height="626" alt="" loading="lazy"></div>'
            f'<div class="wrap">{render_flow(bl)}{dl_tiles()}</div></section>')


def build_home(p: dict) -> str:
    _, groups = split(p["blocks"], "h4")
    out, features = [], []
    for g, bl in groups:
        name = g["s"]
        rest = [b for b in bl if b["t"] != "h2"]
        title = next((f'<h2>{inl(b["s"])}</h2>' for b in bl if b["t"] == "h2"), "")
        if name == "Hero":
            out.append(hero(bl))
        elif name == "Gather":
            out.append(gather(title, rest))
        elif name == "Memory":
            out.append(memory(title, rest))
        elif name == "Day":
            out.append(day(title, rest))
        elif name == "Control":
            out.append(f'<section class="sec" id="control"><div class="wrap">{title}{render_flow(rest)}</div></section>')
        elif name == "AI":
            out.append(agents(title, rest))
        elif name == "More":
            out.append(more(title, rest))
            features = [f"{t} {plain(re.sub(LINK_END, '', text))}" for t, text in map(lead_bold, rest)]
        elif name == "FAQ":
            out.append(f'<section class="sec" id="faq"><div class="wrap faq-grid"><div>{title}</div>{faq(rest)}</div></section>')
        elif name == "Final call to action":
            out.append(cta_section(bl))
        else:
            raise SystemExit(f"unknown home section: {name}")
    # No rating or review here: there are none, and inventing one is against the search engines' rules as well as ours.
    ld = [{"@type": "WebSite", "@id": f"{SITE}/#website", "url": f"{SITE}/", "name": "Alacrán", "alternateName": ["Alacran", "alacran.app"],
           "publisher": {"@id": f"{SITE}/#org"}},
          {"@type": "SoftwareApplication", "@id": f"{SITE}/#app", "name": "Alacrán", "alternateName": "Alacran", "url": f"{SITE}/",
           "description": p["desc"], "applicationCategory": "BusinessApplication", "operatingSystem": "macOS, Debian, Ubuntu",
           "downloadUrl": "https://github.com/kwakuoseikwakye/alacran-releases/releases/latest", "softwareHelp": f"{SITE}/docs",
           "softwareRequirements": "Your own account with Claude Code, Codex or Google Antigravity",
           "license": f"{REPO}/blob/main/LICENSE", "isAccessibleForFree": True, "sameAs": REPO,
           "screenshot": f"{SITE}/screens/{DAY_SHOTS[0]}.webp", "featureList": features,
           "offers": {"@type": "Offer", "price": "0", "priceCurrency": "USD"}, "publisher": {"@id": f"{SITE}/#org"}}]
    return page(p, "\n".join(out), ld, "home")


# ---------------------------------------------------------------- inner pages

def plain(s: str) -> str:
    return html.unescape(re.sub(r"<[^>]+>", "", inl(s)))


def slug(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", plain(s).lower()).strip("-")


def phead(pre: list[dict], route: str) -> str:
    """A page's opening: headline, lede, and either the downloads (Get started) or an example chat."""
    side = "".join(chat(b["lines"]) for b in pre if b["t"] == "chat")
    copy, meta = [], ""
    for b in pre:
        if b["t"] == "chat":
            continue
        if b["t"] == "p" and " / " in b["s"]:  # "Legal / Effective ..." on the two legal pages
            meta = f'<p class="fine">{inl(b["s"].split(" / ", 1)[1])}</p>'
        elif b["t"] == "p" and (row := cta_row(b["s"], tiles=route == "/getting-started")):
            copy.append(row)
        else:
            copy.append(render_flow([b]).replace("<p>", '<p class="lede">', 1))
    return f'<section class="phead{" with-chat" if side else ""}"><div class="wrap"><div class="phead-copy">{"".join(copy)}{meta}</div>{side}</div></section>'


def side_nav(route: str) -> str:
    out = []
    for name, links in LEGAL_SIDE if route in LEGAL else SIDE:
        items = "".join(f'<li><a href="{h}"{cur(h, route)}>{label}</a></li>' for h, label in links)
        out.append(f"<h2>{name}</h2><ul>{items}</ul>")
    return f'<nav class="side" aria-label="Site pages">{"".join(out)}</nav>'


def docs_layout(route: str, secs: list) -> str:
    body, toc = [], []
    for h, bl in secs:
        sid = h["id"] or slug(h["s"])
        picture = shot(SECTION_SHOTS[(route, h["s"])]) if (route, h["s"]) in SECTION_SHOTS else ""
        body.append(f'<section id="{sid}"><h2>{inl(h["s"])}</h2>{render_flow(bl)}{picture}</section>')
        toc.append(f'<li data-t="{sid}"><a href="#{sid}">{e(plain(h["s"]))}</a></li>')
    missing = {k for k in SECTION_SHOTS if k[0] == route} - {(route, h["s"]) for h, _ in secs}
    if missing:
        raise SystemExit(f"SECTION_SHOTS names a heading the copy no longer has: {sorted(missing)}")
    return (f'<div class="wrap docs">{side_nav(route)}<article class="prose">{"".join(body)}</article>'
            f'<aside class="toc" aria-label="On this page"><h2>On this page</h2><ul>{"".join(toc)}</ul></aside></div>')


def packs_layout(route: str, secs: list) -> str:
    jump, rows, tail = [], [], ""
    for h, bl in secs:
        fields = dict(b["s"].split(": ", 1) for b in bl if b["t"] == "p" and re.match(r"^(Commands|Skills|Try first): ", b["s"]))
        if not fields:
            tail += f'<section class="prose"><h2>{inl(h["s"])}</h2>{render_flow(bl)}</section>'
            continue
        sid = slug(h["s"])
        jump.append(f'<a href="#{sid}">{inl(h["s"])}</a>')
        skills = f'<dt>Skills</dt><dd>{inl(fields["Skills"])}</dd>' if "Skills" in fields else ""
        rows.append(f'<section class="item" id="{sid}"><div><h2>{inl(h["s"])}</h2><p>{inl(bl[0]["s"])}</p></div>'
                    f'<div><dl><dt>Commands</dt><dd class="cmds">{" ".join(inl(c) for c in fields["Commands"].split(", "))}</dd>{skills}</dl>{prompt(fields["Try first"], "Try first")}</div></section>')
    return f'<div class="wrap"><nav class="jump" aria-label="Starter packs">{"".join(jump)}</nav>{"".join(rows)}{tail}</div>'


def cases_layout(route: str, secs: list) -> str:
    rows = []
    for h, bl in secs:
        f = dict(re.match(r"^\*\*(\w[\w ]*):\*\* (.+)$", b["s"]).groups() for b in bl if b["s"].startswith("**"))
        ask = prompt(f["Ask"]) if f["Ask"].startswith("“") else f'<p>{inl(f["Ask"])}</p>'
        link = next((f'<p class="more">{inl(b["s"].removeprefix("Link: "))}</p>' for b in bl if b["s"].startswith("Link: ")), "")
        rows.append(f'<section class="item" id="{h["id"] or slug(h["s"])}"><div><h2>{inl(h["s"])}</h2><p>{inl(f["When"])}</p>{link}</div>'
                    f'<div><dl><dt>Ask</dt><dd>{ask}</dd><dt>You get</dt><dd>{inl(f["You get"])}</dd></dl></div></section>')
    return f'<div class="wrap">{"".join(rows)}</div>'


def build_sub(p: dict, cta: list[dict]) -> str:
    pre, secs = split(p["blocks"], "h2")
    route = p["route"]
    layout = {"/templates": packs_layout, "/use-cases": cases_layout}.get(route, docs_layout)
    parts = [phead(pre, route), layout(route, secs)]
    if route not in LEGAL:  # someone reading the terms is not being sold to
        parts.append(cta_section(cta))
    return page(p, "\n".join(parts), [], "legal" if route in LEGAL else "sub")


# ---------------------------------------------------------------- page shell

def head(p: dict, extra_ld: list) -> str:
    url = SITE + ("/" if p["route"] == "/" else p["route"])
    ld = {"@context": "https://schema.org", "@graph": [
        {"@type": "Organization", "@id": f"{SITE}/#org", "name": "Alacrán", "alternateName": "Alacran", "url": f"{SITE}/", "logo": f"{SITE}/logo.png",
         "slogan": "AI that remembers your business", "sameAs": [REPO]},
        {"@type": "WebPage", "url": url, "name": p["title"], "description": p["desc"], "inLanguage": "en", "about": {"@id": f"{SITE}/#app"}}]
        + extra_ld + faq_ld(p["blocks"])}
    twin = ""
    if p["route"] != "/":  # build-md.py writes a Markdown copy of every page but the home page
        ld["@graph"].append({"@type": "BreadcrumbList", "itemListElement": [
            {"@type": "ListItem", "position": 1, "name": "Alacrán", "item": f"{SITE}/"},
            {"@type": "ListItem", "position": 2, "name": LABELS[p["route"]], "item": url}]})
        twin = f'\n  <link rel="alternate" type="text/markdown" href="{url}.md">'
    return f"""<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>{e(p["title"])}</title>
  <meta name="description" content="{e(p["desc"])}">
  <meta name="theme-color" content="#ffffff">
  <link rel="canonical" href="{url}">{twin}
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="Alacrán">
  <meta property="og:url" content="{url}">
  <meta property="og:title" content="{e(p["title"])}">
  <meta property="og:description" content="{e(p["desc"])}">
  <meta property="og:image" content="{OG_IMAGE}">
  <meta property="og:image:secure_url" content="{OG_IMAGE}">
  <meta property="og:image:type" content="image/png">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta property="og:image:alt" content="{OG_ALT}">
  <meta property="og:locale" content="en_US">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="{e(p["title"])}">
  <meta name="twitter:description" content="{e(p["desc"])}">
  <meta name="twitter:image" content="{OG_IMAGE}">
  <meta name="twitter:image:alt" content="{OG_ALT}">
  <script type="application/ld+json">{json.dumps(ld, ensure_ascii=False)}</script>
  <link rel="icon" href="/favicon.png" sizes="128x133" type="image/png">
  <link rel="icon" href="/favicon-32.png" sizes="32x32" type="image/png">
  <link rel="apple-touch-icon" href="/apple-touch-icon.png" sizes="180x180">
  <link rel="preload" href="/fonts/archivo.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="stylesheet" href="/v7.css">
  <script src="/v7.js" defer></script>
  <script src="/brands.js" defer></script>
</head>"""


MAC_CMD = 'xattr -cr "/Applications/Alacran.app"'
MAC_SCOPE = "Use it only on the app you downloaded from this site or the official releases page."
MAC_DIALOG = f"""<dialog class="mac-help" aria-labelledby="mac-title">
  <form method="dialog" class="viewer-bar"><button class="btn btn-ghost viewer-close" value="close">Close</button></form>
  <div class="mac-body">
    <h2 id="mac-title">Your download has started. One more step.</h2>
    <p class="lede">Apple hasn't notarized Alacrán, because that needs a paid Apple Developer account. Until you do this once, your Mac may say “Alacrán is damaged and can’t be opened”. It isn't damaged.</p>
    <ol class="mac-steps">
      <li><b>Install.</b> Open the downloaded <code>.dmg</code> and drag Alacrán into Applications.</li>
      <li><b>Run this in Terminal, once.</b> It clears the quarantine flag macOS puts on downloaded files. {MAC_SCOPE}
        {cmd_block(MAC_CMD)}
      </li>
      <li><b>Open Alacrán</b> from Applications.</li>
    </ol>
    <p class="fine">You only need this for the first install. Updates from inside the app don't need it. <a href="/getting-started">Read the setup guide</a>.</p>
  </div>
</dialog>"""


def page(p: dict, main: str, ld: list, kind: str) -> str:
    return f"""{head(p, ld)}
<body class="{kind}">
<a class="skip" href="#main">Skip to content</a>
{nav(p['route'])}
<main id="main">
{main}
</main>
{FOOTER}
{MAC_DIALOG}
{BMC}
</body>
</html>
"""


def main():
    pages = read_pages(SRC.read_text(encoding="utf-8"))
    # Every inner page closes with the home page's own last section.
    cta = next(bl for g, bl in split(pages[0]["blocks"], "h4")[1] if g["s"] == "Final call to action")
    for p in pages:
        doc = build_home(p) if p["route"] == "/" else build_sub(p, cta)
        target = HERE / ("index.html" if p["route"] == "/" else p["route"].strip("/") + "/index.html")
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(doc, encoding="utf-8")
        print("built", target.relative_to(HERE))


if __name__ == "__main__":
    main()
