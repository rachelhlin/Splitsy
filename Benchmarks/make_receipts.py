"""Generates the fake receipts for the OCR benchmark (jpg + ground truth json).

    python3 Benchmarks/make_receipts.py

Seeded, so the output only changes if Pillow or the font does.
Needs Pillow and DejaVu Sans Mono, or pass --font.
"""

import argparse
import json
import random
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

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
    store = STORES[index % len(STORES)]
    picks = rng.sample(ITEMS, rng.randint(4, 8))
    lines, truth = [], []
    width = 32  # characters per line, like an 80mm thermal printer

    def row(left: str, right: str = ""):
        lines.append(left[: width - len(right) - 1].ljust(width - len(right)) + right)

    lines.append(store.center(width))
    lines.append(f"Server: Sam   Table {rng.randint(1, 30)}".center(width))
    lines.append(f"Check #{rng.randint(100, 999)}".center(width))
    lines.append("")
    for name, price in picks:
        qty = rng.choice([1, 1, 1, 2])
        total = round(price * qty, 2)
        label = f"{qty} {name.upper()}" if qty > 1 else name.upper()
        row(label, money(total))
        truth.append({"name": name.upper(), "price": money(total)})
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


def render(lines, font, rng: random.Random, tilt: float) -> Image.Image:
    line_height = font.size + 10
    paper = Image.new("L", (32 * int(font.size * 0.6) + 60, line_height * len(lines) + 80), 250)
    draw = ImageDraw.Draw(paper)
    for i, text in enumerate(lines):
        draw.text((30, 40 + i * line_height), text, font=font, fill=rng.randint(20, 60))

    # darker background, then rotate
    margin = 120
    photo = Image.new("L", (paper.width + 2 * margin, paper.height + 2 * margin), rng.randint(70, 110))
    photo.paste(paper, (margin, margin))
    photo = photo.rotate(tilt, resample=Image.BICUBIC, expand=True, fillcolor=photo.getpixel((0, 0)))
    photo = photo.filter(ImageFilter.GaussianBlur(radius=rng.choice([0.4, 0.7, 1.0])))

    noise = Image.effect_noise(photo.size, rng.choice([6, 10, 14]))
    return Image.blend(photo, noise, 0.06)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--font", default="/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf")
    parser.add_argument("--out", default=str(Path(__file__).parent / "receipts"))
    args = parser.parse_args()

    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    font = ImageFont.truetype(args.font, 26)
    rng = random.Random(20261204)

    count = 0
    for i in range(8):
        lines, truth = make_receipt(rng, i)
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
