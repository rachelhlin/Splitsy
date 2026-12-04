"""Generates the fake receipts for the OCR benchmark (jpg + ground truth json).

    python3 Benchmarks/make_receipts.py

Seeded, so the output only changes if Pillow, numpy or the fonts do.
Needs Pillow, numpy and the DejaVu, Liberation and FreeFont monospace fonts
(standard on Debian/Ubuntu), or pass --font to use one font for everything.
"""

import argparse
import json
import random
from pathlib import Path

import numpy as np
from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont

FONTS = [
    "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationMono-Regular.ttf",
    "/usr/share/fonts/truetype/freefont/FreeMono.ttf",
]

STORES = ["THE COPPER KETTLE", "NORTHSIDE NOODLE BAR", "BLUE DOOR DINER", "PIER 9 TAQUERIA",
          "LANTERN THAI KITCHEN", "SUNRISE CAFE", "OAK & ASH GRILL", "MOSS STREET PIZZA"]

# some of these have parser keywords inside them (vegeTABLE, CASHew, CARDamom)
ITEMS = [
    ("Vegetable Soup", 7.50), ("Cashew Chicken", 16.25), ("Cardamom Latte", 5.75),
    ("Fish Tacos", 14.00), ("Cheeseburger", 13.50), ("Pad Thai", 15.95), ("Green Curry", 16.50),
    ("Caesar Salad", 11.00), ("Margherita Pizza", 18.00), ("Spring Rolls", 8.00),
    ("Iced Tea", 3.50), ("Draft IPA", 8.00), ("House Fries", 5.00), ("Tiramisu", 9.25),
    ("Chicken Wings", 14.50), ("Mango Sticky Rice", 9.00), ("Espresso", 3.25),
    ("Tipsy Shrimp", 17.75), ("Garlic Bread", 6.00), ("Sparkling Water", 4.00),
]
MODIFIERS = ["  no onions", "  sub oat milk", "  extra spicy", "  on the side"]


def money(x: float) -> str:
    return f"{x:.2f}" if x >= 0 else f"-{abs(x):.2f}"


def make_receipt(rng: random.Random, index: int):
    # printer styles differ: some print "$", some add a tax flag, some use mixed case
    dollar = index % 3 == 1
    tax_flag = index % 4 == 2
    mixed_case = index % 4 == 3
    store = STORES[index % len(STORES)]
    picks = rng.sample(ITEMS, rng.randint(4, 8))
    lines, truth = [], []
    width = 32  # characters per line, like an 80mm thermal printer

    def row(left: str, right: str = "", flag: bool = False):
        right = ("$" if dollar else "") + right + (" T" if flag else "")
        lines.append(left[: width - len(right) - 1].ljust(width - len(right)) + right)

    lines.append(store.center(width))
    lines.append(f"Server: Sam   Table {rng.randint(1, 30)}".center(width))
    lines.append(f"Check #{rng.randint(100, 999)}".center(width))
    lines.append("")
    for name, price in picks:
        qty = rng.choice([1, 1, 1, 2])
        total = round(price * qty, 2)
        printed = name if mixed_case else name.upper()
        label = f"{qty} {printed}" if qty > 1 else printed
        row(label, money(total), flag=tax_flag and rng.random() < 0.5)
        truth.append({"name": printed, "price": money(total)})
        if rng.random() < 0.25:
            lines.append(rng.choice(MODIFIERS).upper())
    if rng.random() < 0.4:
        disc = -round(rng.choice([2.0, 3.0, 5.0]), 2)
        row("HAPPY HOUR DISC", money(disc))
        truth.append({"name": "HAPPY HOUR DISC", "price": money(disc)})
    if rng.random() < 0.4:
        fee = round(sum(float(t["price"]) for t in truth) * 0.04, 2)
        row("SURCHARGE (4.00%)", money(fee))
        truth.append({"name": "SURCHARGE (4.00%)", "price": money(fee)})

    subtotal = round(sum(float(t["price"]) for t in truth), 2)
    tax = round(subtotal * 0.0875, 2)
    total = round(subtotal + tax, 2)
    lines.append("")
    row("SUBTOTAL", money(subtotal))
    row("SALES TAX", money(tax))
    row("TOTAL", money(total))
    lines.append("")
    row("VISA ****0000", money(total))
    lines.append("THANK YOU!".center(width))
    return lines, {"items": truth, "subtotal": money(subtotal), "tax": money(tax), "total": money(total)}


def perspective(image: Image.Image, amount: float, fill: int) -> Image.Image:
    # top edge narrower than the bottom, like a photo taken from slightly below
    w, h = image.size
    d = w * amount
    src = [(0, 0), (w, 0), (w, h), (0, h)]
    dst = [(d, 0), (w - d, 0), (w, h), (0, h)]
    rows = []
    for (x, y), (u, v) in zip(dst, src):
        rows.append([x, y, 1, 0, 0, 0, -u * x, -u * y])
        rows.append([0, 0, 0, x, y, 1, -v * x, -v * y])
    coeffs = np.linalg.solve(np.array(rows, dtype=float), np.array([c for p in src for c in p], dtype=float))
    return image.transform(image.size, Image.PERSPECTIVE, tuple(coeffs), Image.BICUBIC, fillcolor=fill)


def render(lines, font, rng: random.Random, tilt: float) -> Image.Image:
    line_height = font.size + 10
    paper = Image.new("L", (32 * int(font.size * 0.6) + 60, line_height * len(lines) + 80), 250)
    draw = ImageDraw.Draw(paper)
    # thermal ink fades; some receipts are much lighter than others
    ink = rng.choice([30, 45, 70, 95])
    for i, text in enumerate(lines):
        draw.text((30, 40 + i * line_height), text, font=font, fill=ink + rng.randint(-10, 10))

    # darker background, then rotate
    margin = 120
    photo = Image.new("L", (paper.width + 2 * margin, paper.height + 2 * margin), rng.randint(70, 110))
    photo.paste(paper, (margin, margin))
    background = photo.getpixel((0, 0))
    if tilt:
        photo = perspective(photo, rng.choice([0.02, 0.04]), background)
    photo = photo.rotate(tilt, resample=Image.BICUBIC, expand=True, fillcolor=background)
    photo = photo.filter(ImageFilter.GaussianBlur(radius=rng.choice([0.4, 0.7, 1.0])))

    # uneven light: one side of the photo darker than the other
    shade = Image.linear_gradient("L").rotate(rng.choice([90, -90]), expand=True).resize(photo.size)
    shade = shade.point(lambda v: 255 - int(v * rng.choice([0.25, 0.4])))
    photo = ImageChops.multiply(photo, shade)

    noise = Image.effect_noise(photo.size, rng.choice([6, 10, 14]))
    return Image.blend(photo, noise, 0.06)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--font", help="use this one font instead of rotating through FONTS")
    parser.add_argument("--out", default=str(Path(__file__).parent / "receipts"))
    args = parser.parse_args()

    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    rng = random.Random(20261204)

    count = 0
    for i in range(8):
        lines, truth = make_receipt(rng, i)
        font = ImageFont.truetype(args.font or FONTS[i % len(FONTS)], 26)
        for tilt in (0, 4, 8):
            # alternate left/right
            signed = tilt if i % 2 == 0 else -tilt
            name = f"receipt-{i + 1:02d}-tilt{tilt}"
            image = render(lines, font, random.Random(f"{i}-{tilt}"), signed)
            image.save(out / f"{name}.jpg", quality=85)
            (out / f"{name}.json").write_text(json.dumps({**truth, "tiltDegrees": signed}, indent=2) + "\n")
            count += 1
    print(f"Wrote {count} receipts to {out}")


if __name__ == "__main__":
    main()
