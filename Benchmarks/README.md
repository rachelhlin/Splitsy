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
(alternating directions), with blur, noise and a background. The tilted ones also get a
slight perspective skew. Ink darkness, lighting across the page, font (three monospace
fonts) and printer style ("$" before prices, a "T" tax flag, mixed-case names) vary between
receipts. Each `.jpg` has a `.json` with
the true items, prices and totals. They include the cases the parser has to get right:
discount lines, card surcharges, quantities, modifier lines with no price, payment lines, and
item names containing words like "table", "cash" and "card". No real stores, people or card
numbers are used.

`make_receipts.py` regenerates them (seeded, so the output is reproducible with the same
Pillow, numpy and fonts).

Synthetic receipts are still cleaner than real photos: no crumpling, creases, glare, curled
paper or handwriting, and every receipt uses the same layout. Treat the numbers as a controlled comparison between stages, not as real-world
accuracy. To check real-world accuracy, add your own receipts in the same format (blur or
crop anything personal first).

## Metrics

- **Items found**: true items matched by name (at least 75% similar after removing case and
  punctuation, to allow OCR typos), out of all true items.
- **Prices right**: matched items whose price is exactly right, out of matched items.
- **Exact receipts**: every item found, every price right, nothing extra.
- **Reconciled**: the parsed items add up exactly to the parsed subtotal. This is the check the
  app uses to decide whether to ask for a cloud re-read, so it's what users actually see.
  It is not the same as accurate: if the subtotal is misread too, a wrong reading can still
  reconcile. Items found, prices right and exact receipts are compared with the ground truth.
- **Avg seconds**: OCR plus parsing per receipt (on your Mac, not an iPhone), plus the server
  round trip for stage 3.
- **Claude calls, tokens, est. cost**: stage 3 only. Only receipts that don't reconcile are
  sent, like in the app. Tokens come from the server's response. Cost is only shown if you
  pass the model's prices (dollars per million tokens), so check the current pricing page.

## Running

From the repo root, on a Mac:

```bash
swift run -c release ocr-bench
```

That's free and runs offline. Stage 3 calls your deployed server, which calls Claude and costs
money, so it won't run without `--yes`, and it stops after `--max-calls` (default 10) re-reads:

```bash
export SPLITSY_APP_SECRET=...   # so it isn't saved in your shell history
swift run -c release ocr-bench --rescan https://<your-project>.vercel.app/api/rescan \
  --input-price <$/M input tokens> --output-price <$/M output tokens> --max-calls 10 --yes
```

A failed request is counted as a miss and the run continues.

It prints a table and writes two files:

- `Benchmarks/results/ocr-<time>.json`: per-receipt scores (ignored by git).
- `Benchmarks/summaries/ocr-<date>[-cloud].json`: the table plus date, commit, macOS version,
  model and prices. No server URL, secret or receipt text, so it's fine to commit.

## Results

Not run yet: Apple Vision only runs on macOS and iOS. After running, commit the summary file and
paste the table here.
