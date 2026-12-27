#!/usr/bin/env python3
"""Draw the Alacrán mark and write every file that carries it.

    python3 scripts/generate-logo.py     # needs Pillow; run from the repo root

The mark is a scorpion in profile, built from two kinds of shape only: discs
(the head, the body and the tail, shrinking as the tail curls over) and
crescents (the stinger and the two claws). The geometry below IS the artwork.
Change a number and rerun; never edit an output by hand.

It replaced the recoloured owner-supplied artwork (landing/scorpion.png, which
no script reads any more) on 2026-12-28. That one was a detailed drawing that
turned into a blob at the 18px the sidebar shows it at,
could not be tinted or animated, and was not square, so every consumer had to
size it by width or squash it. This one is the same picture at 16px and at
1024px, and the app draws it as real vector (components/alacran-mark.tsx).

Outputs, all committed so no build needs Pillow or this script:

    components/alacran-mark-shapes.ts   the shapes, for the app's inline SVG
    scripts/launch.html                 the mark inside the launch screen (between its two markers)
    app/icon.png                        browser tab icon
    components/alacran-icon-master.png  1024x1024 app icon on its dark plate (macOS .icns)
    components/alacran-icon-512.png     the same, 512x512 (Linux hicolor icon)
    landing/logo.png, mark-white.png    the website's header mark (in the website's red), and its white twin
    landing/favicon.png, favicon-32.png, apple-touch-icon.png

ponytail: the website files keep their old canvas sizes (600x626, 128x133,
512x534) with the square mark centred, because thirteen generated pages carry
those numbers in their markup. Make them square when landing/build-site.py is
next regenerated, and change the sizes there in the same commit.
"""

import math
import os
import re

from PIL import Image, ImageChops, ImageDraw, ImageFilter

BOX = 96.0   # the mark's own square; every coordinate below ends up inside it
MARGIN = 6.0

# --- the artwork ------------------------------------------------------------
BEADS = (9.0, 8.1, 7.3, 6.6, 6.0, 5.5, 5.0, 4.6)  # radii, head first
GAP = 1.1          # between neighbouring beads
BODY = 14.5        # the straight run before the tail lifts
CURL = (28.0, 21.0, 215.0)   # the tail's radius at its root and at its end, over this many degrees
BULB = 5.3         # the stinger's bulb
FANG = 17.0        # the stinger's length
CLAW_REACH, CLAW_ROOT, CLAW_TIP, CLAW_THIN, CLAW_FAT = 22.5, 6.4, 4.2, 3.0, 4.2

BRAND = (225, 29, 53)        # --brand in app/globals.css
SITE_BG = (244, 242, 238)    # --bg in landing/v6.css
SITE_RED = (214, 32, 47)     # --red in landing/v6.css: the website's one accent, and its logo's
PLATE = ((43, 43, 48), (19, 19, 21))        # the app icon's plate, top to bottom
PLATE_MARK = ((255, 82, 102), (225, 29, 53))  # the mark on it, top to bottom


def along(s):
    """Where the scorpion's spine is after `s` units: (x, y, heading)."""
    r0, r1, sweep = CURL
    if s <= BODY:
        return s, 0.0, 0.0
    x, y, a = BODY, 0.0, 0.0
    steps = 800
    ds = (s - BODY) / steps
    for _ in range(steps):  # the radius changes as it goes, so walk it
        a += ds / (r0 + (r1 - r0) * min(1.0, a / math.radians(sweep)))
        x += ds * math.cos(a)
        y -= ds * math.sin(a)
    return x, y, a


def arc(a, b, sag):
    """The circular arc from a to b whose middle sits `sag` off the chord.
    Returns (radius, large-arc flag, sweep flag, sampled points)."""
    (ax, ay), (bx, by) = a, b
    c = math.hypot(bx - ax, by - ay)
    nx, ny = (by - ay) / c, -(bx - ax) / c
    mx, my = (ax + bx) / 2, (ay + by) / 2
    r = (c * c / 4 + sag * sag) / (2 * abs(sag))
    off = sag - math.copysign(r, sag)
    ox, oy = mx + off * nx, my + off * ny
    a0 = math.atan2(ay - oy, ax - ox)
    turn = (math.atan2(by - oy, bx - ox) - a0) % (2 * math.pi)
    via = (math.atan2(my + sag * ny - oy, mx + sag * nx - ox) - a0) % (2 * math.pi)
    if via > turn:
        turn -= 2 * math.pi
    pts = [(ox + r * math.cos(a0 + turn * i / 48), oy + r * math.sin(a0 + turn * i / 48)) for i in range(49)]
    return r, int(abs(turn) > math.pi), int(turn > 0), pts


def crescent(a, b, outer, inner):
    """The shape between two arcs that share their ends: a claw, or a fang."""
    out = arc(a, b, outer)
    back = arc(b, a, -inner)
    path = (
        f"M{a[0]:.2f} {a[1]:.2f}"
        f"A{out[0]:.2f} {out[0]:.2f} 0 {out[1]} {out[2]} {b[0]:.2f} {b[1]:.2f}"
        f"A{back[0]:.2f} {back[0]:.2f} 0 {back[1]} {back[2]} {a[0]:.2f} {a[1]:.2f}Z"
    )
    return path, out[3] + back[3][1:-1]


def build():
    """Lay the scorpion out, then fit it to the box. Returns (beads, crescents)."""
    beads, s = [], 0.0
    for i, r in enumerate(BEADS):
        if i:
            s += BEADS[i - 1] + r + GAP
        x, y, _ = along(s)
        beads.append((x, y, r))
    bx, by, heading = along(s + BEADS[-1] + BULB + GAP)
    beads.append((bx, by, BULB))

    dx, dy = math.cos(heading), -math.sin(heading)  # where the tail is pointing at the bulb
    ix, iy = dy, -dx                                # toward the middle of the curl
    hx, hy, _ = beads[0]
    raw = [
        ((bx - dx * BULB * 0.55, by - dy * BULB * 0.55),
         (bx + (dx * 0.78 + ix * 0.62) * FANG, by + (dy * 0.78 + iy * 0.62) * FANG), -5.2, -1.0),
        ((hx - 3.0, hy - CLAW_ROOT), (hx - CLAW_REACH, hy - CLAW_TIP), -CLAW_FAT - CLAW_THIN, -CLAW_THIN),
        ((hx - 3.0, hy + CLAW_ROOT), (hx - CLAW_REACH, hy + CLAW_TIP), CLAW_FAT + CLAW_THIN, CLAW_THIN),
    ]

    pts = [p for x, y, r in beads for p in ((x - r, y - r), (x + r, y + r))]
    for a, b, outer, inner in raw:
        pts += crescent(a, b, outer, inner)[1]
    x0, x1 = min(p[0] for p in pts), max(p[0] for p in pts)
    y0, y1 = min(p[1] for p in pts), max(p[1] for p in pts)
    k = (BOX - 2 * MARGIN) / max(x1 - x0, y1 - y0)
    ox = (BOX - (x1 - x0) * k) / 2 - x0 * k
    oy = (BOX - (y1 - y0) * k) / 2 - y0 * k

    def fit(p):
        return (round(p[0] * k + ox, 2), round(p[1] * k + oy, 2))

    return (
        [(*fit((x, y)), round(r * k, 2)) for x, y, r in beads],
        [crescent(fit(a), fit(b), outer * k, inner * k) for a, b, outer, inner in raw],
    )


BEAD_LIST, CRESCENTS = build()
STINGER, CLAWS = CRESCENTS[0], CRESCENTS[1:]


# --- vector outputs ----------------------------------------------------------

def svg_shapes(indent="      "):
    """The mark's shapes as SVG elements. Beads carry their order (--i), head first, so the launch screen can
    light them in turn."""
    lines = [f'<path class="claw" d="{path}"/>' for path, _ in CLAWS]
    lines += [f'<circle class="bead" style="--i:{i}" cx="{x}" cy="{y}" r="{r}"/>' for i, (x, y, r) in enumerate(BEAD_LIST)]
    lines.append(f'<path class="fang" style="--i:{len(BEAD_LIST)}" d="{STINGER[0]}"/>')
    return "\n".join(indent + line for line in lines)


def write_shapes_ts(path="components/alacran-mark-shapes.ts"):
    beads = "\n".join(f"  [{x}, {y}, {r}]," for x, y, r in BEAD_LIST)
    claws = "\n".join(f'  "{p}",' for p, _ in CLAWS)
    body = f"""// Generated by scripts/generate-logo.py. Never edit by hand: change the script and rerun.

/** The mark is drawn in a square this many units on a side. */
export const MARK_BOX = {int(BOX)}

/** [cx, cy, r]. The head first, then the body and tail, and the stinger's bulb last. */
export const MARK_BEADS: ReadonlyArray<readonly [number, number, number]> = [
{beads}
]

/** The stinger's point, drawn after the last bead. */
export const MARK_FANG = "{STINGER[0]}"

/** The two claws in front of the head. */
export const MARK_CLAWS: readonly string[] = [
{claws}
]
"""
    with open(path, "w", encoding="utf-8") as f:
        f.write(body)
    print(f"  wrote {path}")


def write_launch_mark(path="scripts/launch.html"):
    """Swap the mark inside the launch screen, between its two markers, so that page can never show an old one."""
    with open(path, encoding="utf-8") as f:
        page = f.read()
    block = f"<!-- mark:start -->\n{svg_shapes()}\n      <!-- mark:end -->"
    page, n = re.subn(r"<!-- mark:start -->.*?<!-- mark:end -->", lambda _: block, page, flags=re.S)
    if n != 1:
        raise SystemExit(f"{path}: expected one mark:start/mark:end pair, found {n}")
    with open(path, "w", encoding="utf-8") as f:
        f.write(page)
    print(f"  wrote the mark into {path}")


# --- raster outputs -----------------------------------------------------------

def mask(size, supersample=8):
    """The mark as an alpha mask, `size` pixels square. Drawn large and scaled down, which is the anti-aliasing."""
    big = size * supersample
    k = big / BOX
    img = Image.new("L", (big, big), 0)
    d = ImageDraw.Draw(img)
    for x, y, r in BEAD_LIST:
        d.ellipse([(x - r) * k, (y - r) * k, (x + r) * k, (y + r) * k], fill=255)
    for _, pts in CRESCENTS:
        d.polygon([(x * k, y * k) for x, y in pts], fill=255)
    return img.resize((size, size), Image.LANCZOS)


def flat(size, colour=BRAND):
    out = Image.new("RGBA", (size, size), colour + (0,))
    out.putalpha(mask(size))
    return out


def gradient(size, top, bottom):
    ramp = Image.new("RGB", (1, size))
    ramp.putdata([tuple(round(top[i] + (bottom[i] - top[i]) * y / (size - 1)) for i in range(3)) for y in range(size)])
    return ramp.resize((size, size))


def on_canvas(mark, width, height):
    """The square mark centred on a canvas of another size (see the ponytail note at the top)."""
    out = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    out.paste(mark, ((width - mark.width) // 2, (height - mark.height) // 2), mark)
    return out


def squircle(size, inset, supersample=4):
    """macOS's icon shape, near enough: a superellipse, which is what gives the corners their continuous curve."""
    big = size * supersample
    half = (size / 2 - inset) * supersample
    pts = []
    for i in range(720):
        t = 2 * math.pi * i / 720
        c, s = math.cos(t), math.sin(t)
        pts.append((big / 2 + half * math.copysign(abs(c) ** 0.4, c), big / 2 + half * math.copysign(abs(s) ** 0.4, s)))
    img = Image.new("L", (big, big), 0)
    ImageDraw.Draw(img).polygon(pts, fill=255)
    return img.resize((size, size), Image.LANCZOS)


def app_icon(size=1024):
    """The icon in the Dock and the installer: the mark on a dark plate, with an ember under it.

    A bare transparent mark is what shipped before. macOS 26 and later put any icon that is not plate-shaped
    inside a grey plate of their own, so drawing ours is the only way to choose what it looks like."""
    u = size / 1024
    plate = squircle(size, round(100 * u))
    icon = Image.new("RGBA", (size, size), (0, 0, 0, 0))

    shadow = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    shadow.putalpha(plate.point(lambda v: v * 90 // 255))
    icon.alpha_composite(ImageChops.offset(shadow.filter(ImageFilter.GaussianBlur(16 * u)), 0, round(12 * u)))

    face = gradient(size, *PLATE).convert("RGBA")
    ember = Image.new("L", (size, size), 0)
    ImageDraw.Draw(ember).ellipse([size * 0.2, size * 0.24, size * 0.8, size * 0.84], fill=70)
    glow = Image.new("RGBA", (size, size), PLATE_MARK[1] + (0,))
    glow.putalpha(ember.filter(ImageFilter.GaussianBlur(110 * u)))
    face.alpha_composite(glow)
    # A hairline of light along the top edge, so the plate has an edge on a dark Dock.
    inner = squircle(size, round(100 * u) + max(1, round(3 * u)))
    rim = Image.new("RGBA", (size, size), (255, 255, 255, 0))
    rim.putalpha(ImageChops.multiply(ImageChops.subtract(plate, inner), gradient(size, (70,) * 3, (0,) * 3).convert("L")))
    face.alpha_composite(rim)
    face.putalpha(plate)
    icon.alpha_composite(face)

    side = round(560 * u)
    at = ((size - side) // 2, (size - side) // 2 + round(4 * u))
    m = mask(side)
    drop = Image.new("RGBA", (side, side), (0, 0, 0, 0))
    drop.putalpha(m.point(lambda v: v * 110 // 255))
    icon.alpha_composite(drop.filter(ImageFilter.GaussianBlur(14 * u)), (at[0], at[1] + round(10 * u)))
    mark = gradient(side, *PLATE_MARK).convert("RGBA")
    mark.putalpha(m)
    icon.alpha_composite(mark, at)
    return icon


def save(img, path, quantize=False):
    if quantize:  # flat art on transparency: a small palette loses nothing
        img = img.quantize(colors=64, method=Image.FASTOCTREE)
    img.save(path, optimize=True)
    print(f"  wrote {path} ({img.size[0]}x{img.size[1]}, {os.path.getsize(path) / 1024:.0f} KB)")


def main():
    write_shapes_ts()
    write_launch_mark()

    save(on_canvas(flat(512), 512, 534), "app/icon.png", quantize=True)
    save(app_icon(1024), "components/alacran-icon-master.png")
    save(app_icon(512), "components/alacran-icon-512.png")

    save(on_canvas(flat(600, SITE_RED), 600, 626), "landing/logo.png", quantize=True)
    save(on_canvas(flat(600, (255, 255, 255)), 600, 626), "landing/mark-white.png")
    save(on_canvas(flat(128, SITE_RED), 128, 133), "landing/favicon.png", quantize=True)
    save(flat(32, SITE_RED), "landing/favicon-32.png")
    touch = Image.new("RGB", (180, 180), SITE_BG)
    inner = flat(round(180 * 0.82), SITE_RED)
    touch.paste(inner, ((180 - inner.width) // 2,) * 2, inner)
    save(touch, "landing/apple-touch-icon.png")


if __name__ == "__main__":
    main()
