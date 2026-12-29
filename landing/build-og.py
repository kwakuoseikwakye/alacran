#!/usr/bin/env python3
"""Draw og.png, the 1200x630 card link previews show (Slack, iMessage, X, LinkedIn).

Rerun after changing the headline, the palette or screens/keep.webp. Needs
Pillow and fontTools. The site's own font is read from fonts/ (woff2 is
unpacked to a temp dir for Pillow). Colours match v7.css.
"""
import pathlib
import tempfile

from fontTools.ttLib import TTFont
from PIL import Image, ImageDraw, ImageFilter, ImageFont

HERE = pathlib.Path(__file__).parent
W, H = 1200, 630
RED, WHITE, SOFT, APP = (200, 20, 43), (255, 255, 255), (236, 170, 179), (27, 27, 29)

src = TTFont(HERE / "fonts" / "archivo.woff2")
AXES = [a.axisTag for a in src["fvar"].axes]
src.flavor = None
TTF = str(pathlib.Path(tempfile.mkdtemp()) / "archivo.ttf")
src.save(TTF)


def archivo(size: int, weight: int, width: int = 100) -> ImageFont.FreeTypeFont:
    f = ImageFont.truetype(TTF, size)
    f.set_variation_by_axes([{"wght": weight, "wdth": width}[a] for a in AXES])
    return f


card = Image.new("RGB", (W, H), RED)

# The Save card from the real app, running off the right and bottom edges.
shot = Image.open(HERE / "screens" / "keep.webp").convert("RGB")
shot = shot.crop((0, 404, shot.width, shot.height))  # the card alone
sw = 760
shot = shot.resize((sw, round(sw * shot.height / shot.width)), Image.LANCZOS)
x, y = 560, 352
shadow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
ImageDraw.Draw(shadow).rounded_rectangle((x, y + 12, x + sw, y + 400), radius=20, fill=(40, 0, 8, 130))
shadow = shadow.filter(ImageFilter.GaussianBlur(24))
card.paste(shadow, (0, 0), shadow)
d = ImageDraw.Draw(card)
d.rounded_rectangle((x, y, x + sw, y + 400), radius=18, fill=APP)
card.paste(shot, (x, y + 14))

# The scorpion is red, so it sits on white.
d.rounded_rectangle((64, 52, 128, 116), radius=15, fill=WHITE)
logo = Image.open(HERE / "logo.png").convert("RGBA")
logo = logo.resize((46, round(46 * logo.height / logo.width)), Image.LANCZOS)
card.paste(logo, (96 - logo.width // 2, 84 - logo.height // 2), logo)
d.text((146, 84), "Alacrán", font=archivo(34, 640, 112), fill=WHITE, anchor="lm")

head = archivo(92, 660, 116)
d.text((62, 222), "AI that ", font=head, fill=WHITE, anchor="ls")
at = 62 + d.textlength("AI that ", font=head)
d.text((at, 222), "forgets", font=head, fill=SOFT, anchor="ls")
d.rounded_rectangle((at - 8, 190, at + d.textlength("forgets", font=head) + 8, 199), radius=4, fill=WHITE)
d.text((62, 312), "remembers your", font=head, fill=WHITE, anchor="ls")
d.text((62, 402), "business.", font=head, fill=WHITE, anchor="ls")

for i, line in enumerate(("Chat with your own AI about", "your company. Free, for Mac", "and Linux.")):
    d.text((64, 484 + i * 38), line, font=archivo(29, 450), fill=WHITE, anchor="ls")

card.save(HERE / "og.png", optimize=True)
print(f"wrote {HERE / 'og.png'}")
