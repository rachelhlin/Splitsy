# OCR benchmark

Measures how much each stage of Splitsy's receipt pipeline helps, on receipts where the right
answer is known.

| Stage | What runs | Where |
|---|---|---|
| 1. Vision only | Apple Vision text recognition, boxes joined into lines by height | On device |
| 2. + tilt correction | Same OCR, but boxes are rotated level before joining (`RowGrouper`) | On device |
| 3. + cloud when off | Stage 2, then receipts whose items don't match the printed subtotal go to `/api/rescan` (Claude reads the photo, the server checks the sum and retries) | Server + Claude |

All three stages use the app's own code: `VisionOCR`, `RowGrouper` and `ReceiptParser` from
`Splitsy/Scanning`, built into the `SplitsyCore` package.

## Receipts

`receipts/` has 24 synthetic receipts: 8 made-up menus, each photographed at 0°, 4° and 8°
(alternating directions), with blur, noise and a background. Each `.jpg` has a `.json` with
the true items, prices and totals. They include the cases the parser has to get right:
discount lines, card surcharges, quantities, modifier lines with no price, payment lines, and
item names containing words like "table", "cash" and "card". No real stores, people or card
numbers are used.

`make_receipts.py` regenerates them (seeded, so the output is reproducible with the same
Pillow version and font).

Synthetic receipts are cleaner than real photos: no crumpling, shadows, faded thermal ink or
perspective. Treat the numbers as a controlled comparison between stages, not as real-world
accuracy. To check real-world accuracy, add your own receipts in the same format (blur or
crop anything personal first).

## Metrics

- **Items found**: true items matched by name (at least 75% similar after removing case and
  punctuation, to allow OCR typos), out of all true items.
- **Prices right**: matched items whose price is exactly right, out of matched items.
- **Exact receipts**: every item found, every price right, nothing extra.
- **Reconciled**: the parsed items add up exactly to the parsed subtotal. This is the check the
  app uses to decide whether to ask for a cloud re-read, so it's what users actually see.
- **Avg seconds**: OCR plus parsing per receipt (on your Mac, not an iPhone), plus the server
  round trip for stage 3.
- **Avg tokens**: Claude tokens per receipt for stage 3, from the server's response. Multiply by
  the model's price per token for cost.

## Running

From the repo root, on a Mac:

```bash
swift run -c release ocr-bench
```

Stage 3 calls your deployed server and costs a few cents per receipt that needs it:

```bash
swift run -c release ocr-bench --rescan https://<your-project>.vercel.app/api/rescan --secret <SPLITSY_APP_SECRET>
```

It prints a summary table and writes per-receipt results to `Benchmarks/results/` (ignored by git).

## Results

Not run yet: Apple Vision only runs on macOS and iOS. Paste the summary table here after
running it, with the date, macOS version and model.
