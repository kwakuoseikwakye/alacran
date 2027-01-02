---
name: Alacrán website (v7)
description: A white page with one red field. The correction is the picture; the old line struck out, the new one below it, saved to a file you own.
colors:
  bg: "#ffffff"
  mist: "#f4f4f5"
  text: "#17171a"
  text-2: "#4a4a52"
  text-3: "#5f5f68"
  line: "#e3e3e7"
  line-2: "#cfcfd6"
  red: "#c8142b"
  marker: "#a81024"
  app: "#1c1c1e"
  app-up: "#2a2a2e"
  app-red: "#ff3347"
typography:
  display:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "clamp(2.7rem, 6.2vw, 5.6rem)"
    fontWeight: 660
    fontStretch: "116%"
    lineHeight: 0.98
    letterSpacing: "-0.045em"
  page-title:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "clamp(2.4rem, 5.6vw, 4.6rem)"
    fontWeight: 640
    fontStretch: "116%"
    letterSpacing: "-0.04em"
  prose-heading:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "clamp(1.55rem, 2.5vw, 2.05rem)"
    fontWeight: 640
    fontStretch: "108%"
    letterSpacing: "-0.026em"
  mono:
    fontFamily: "JetBrains Mono, ui-monospace, SF Mono, Menlo, monospace"
rounded:
  pill: "999px"
  window: "16px"
  panel: "18px"
  box: "14px"
---

# Design System: Alacrán website (v7)

Applies to the public website (`landing/`), not the desktop app. The words are in `docs/website-copy.md`, the pages are
built by `landing/build-site.py`, the look is `landing/v7.css` and the behaviour `landing/v7.js`. Where this file and the
stylesheet disagree, the stylesheet is right and this file needs fixing.

## The idea: The Correction

Every AI chat starts as a stranger. Alacrán's answer is one small act: you say something changed, it strikes the old line
out of your company file and writes the new one below it, and you press Keep. That act is the headline (AI that
~~forgets~~ remembers your business), the hero (a chat and the file it changes, side by side) and the link-preview image.
The folder scene after it says the same thing in motion, and nothing else on the site competes with them.

It replaced the calm grey page with stacked slabs (v6), which drew the mechanism as an abstract picture. This one shows
the app and the file.

## Rules

1. **One red field.** Red fills the hero and the panel behind the draft that waits for approval. Everywhere else it is a
   thin line, a dot or a focus ring. No second accent colour.
2. **Red means "you".** In the levels table, on the captures and in the demo, a filled red dot is a step that waits for the
   person, a red ring is one the AI is only told to stop at, and grey goes ahead. Never use red for decoration there.
3. **The main button is black**, white on the red field. Red buttons would make rule 2 a lie.
4. **Dark means the app.** Dark surfaces are Alacrán's own windows, terminal commands and the closing section. The page
   itself has no dark mode.
5. **Mono means "on disk or typed".** JetBrains Mono is for file contents, paths and commands, never a label style.
6. **Real captures, life size at most.** Screens come from the running app with a made-up company, are never drawn larger
   than the app shows them, and say "Example company". Phones get a capture taken at phone width, not a shrunken one.
7. **Lines, not cards.** Lists are rows with a hairline between them. A box is for something you can copy or press.
8. **Two memorable moments.** The correction in the hero and the folder scene after it. No tickers, number strips or badges.

## Type

Archivo, one variable file, used at normal width for text and wider (108 to 118%) for headings. The width does the work
that a second typeface or colour would. Headings are 640 to 660 weight with tight tracking; body is 400 at 1.0625 to
1.125rem. Long text is capped at 46rem.

## Layout

One centred column with a fluid gutter (`--gut`). Guides, departments and legal pages use three columns: site guide, text,
"On this page". Starter packs and use cases are rows with the name on the left and what you get on the right.

Breakpoints: 1100px (the "On this page" list goes), 900px (menu folds, one column, side lists go), 720px (tables restack,
phone captures, room under the footer for the support button), 480px and 350px (tighter header). The body uses
`overflow-x: clip`, never `hidden`, which would break the sticky header and lists.

## Motion

One idea at every size: **the correction line**. It is drawn, it opens into a field, words fall away from it, things get written
down. If a new effect isn't one of those, it probably doesn't belong. All of it is CSS in the last part of `v7.css`; `v7.js` only
splits headings into words. No library.

- **The opening (cinematic, about 1.2 seconds).** A red line is drawn at the height of the crossed-out word and opens into the red
  field. "forgets" is struck, "remembers" grows from thin to full weight. The hero's words are white on white until the field
  reaches them, so they are painted at once and the page is not slower for it. Never fade the first paragraph in.
- **Between pages.** The new page opens out of a line across the old one, and the header stays put (`@view-transition`).
- **The folder scene (pinned, the home page's one big moment).** Eight loose facts, a new chat that forgets them, then each goes into the
  folder and the camera goes in after them. The folder's front is the next section's grey, so the zoom ends as that section.
- **Follows the scrollbar.** "forgets" comes apart; the hero windows and every capture swing up to face you; the red panel opens
  from a line; the dots of the levels land one by one; the AI marks roll to their places; lines are drawn; the last section widens and
  its words light up. In the guides, a red line under the header shows how far down you are.
- **Headings** arrive word by word, once. The heading's `aria-label` keeps the sentence whole for a screen reader.
- **The hero demo** plays once: strike, two messages, the Save card, and Keep pressed for the visitor after about nine seconds. It has
  Pause, Continue and "Play it again", and it stops the moment someone touches or tabs into the card. The windows reserve their
  final height, so saving never moves the page.

Limits. Text that is being read never moves: paragraphs, table words and list text stay still. Move `transform`, `opacity` and `clip-path`
only (the one exception is the weight of "remembers"). With reduced motion nothing animates and the scene is a plain list; so it is
without JavaScript, in a window under 540px high and in a browser without scroll-driven animation. The site's test checks this.
A `view()` timeline inside `overflow: hidden` never moves, because `hidden` makes a scroller: use `overflow: clip`.

## Do

- Edit `docs/website-copy.md` for words and `landing/build-site.py` for structure, never the generated HTML. Then, from the
  repository root: `python3 landing/build-site.py && python3 landing/build-md.py && python3 landing/test_landing.py`.
  `build-site.py` and `build-og.py` need Pillow.
- Use `landing/logo.png` for the scorpion, sized by width with `height: auto`. Never redraw it. On red it sits on a white tile.
- Take vendor marks from `landing/brands.js`. A vendor with no mark there gets its first letter.
- Keep fonts in `landing/fonts/`, and end every page with the Buy Me a Coffee widget.
- Write down where every shipping image came from, in `docs/website-assets.md`.

## Don't

- Don't invent customers, counts, quotes or benchmarks. There are none.
- Don't write an em dash in HTML or CSS, or load anything from a third party beyond the widget. The test fails on both.
- Don't go back to the receipt-book look, the warm grey page with thin headings, or isometric slabs.

## Outside the system

The Buy Me a Coffee button brings its own colour and shape. It is required, and is not a pattern to copy.
