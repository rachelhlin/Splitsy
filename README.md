# Splitsy

An iOS app for splitting a group bill. Scan the receipt, say who had what in plain English, and
everyone gets an exact total, with tax and tip split in proportion to what they ordered.

<!-- Screenshots go here once captured (see docs/screenshots/). -->

## Key features

- Scan a receipt with the camera or pick a photo. Text is read on the phone.
- Fix anything the scan got wrong, then add the people at the table.
- Tap who had what, or type it: "I had the steak, Sam and Priya split the pancakes, no tip on drinks".
- Tax and tip are shared by what each person ordered, and every total is exact to the cent.
- If the scanned items don't add up to the printed subtotal, the app tells you and can ask
  Claude to re-read the photo (only if you allow it).
- Undo for anything the assistant changed.

## Technical highlights

- **Native Swift and SwiftUI.** A five-screen flow built on one observable `Bill` model.
- **On-device OCR with tilt correction.** Apple Vision returns loose boxes of text. For photos
  taken at an angle, the app measures the tilt from the boxes' bottom edges and levels them
  before joining them into lines, so prices stay with their items.
- **Scans that check themselves.** The printed subtotal is the answer key. When a cloud re-read
  is needed, the server checks Claude's items against the subtotal the phone read, not just the
  one Claude read, and says which one they matched.
- **An agent that edits the bill but never does math.** Claude gets five tools (`add_people`,
  `set_assignments`, `set_tip`, `set_tax`, `get_split`) and works in a loop until the split is
  done. Every amount on screen comes from code.
- **One split engine, two languages.** Splitting is done in whole cents with a fixed rounding
  rule, written in Swift for the app and TypeScript for the server, and both are tested
  against the same fixture file.
- **Measured, not guessed.** An eval set of conversations with known answers chose the model
  and caught a prompt bug. A separate benchmark measures each OCR stage.

## Architecture

```mermaid
flowchart LR
    subgraph Phone["iPhone app (Swift)"]
        OCR["Vision OCR<br/>tilt correction, parser"] --> Bill["Bill + SplitMath<br/>cent-exact split"]
        Chat["Chat box"] --> Bill
    end
    subgraph Server["Vercel (TypeScript)"]
        Agent["/api/agent<br/>tool loop"]
        Rescan["/api/rescan<br/>read, check sum, retry"]
    end
    Chat -- "bill + message" --> Agent
    OCR -- "photo, only if totals don't match<br/>and you allow it" --> Rescan
    Agent <--> Claude["Claude API"]
    Rescan <--> Claude
```

**Reading a receipt.** Vision returns separate boxes of text, so "BURGER" and "12.99" arrive apart.
`RowGrouper` joins boxes that share a line after rotating them level (tilt = median angle of the
boxes' bottom edges). `ReceiptParser` turns lines into items, discounts and fees, and pulls out the
printed subtotal, tax and total. If the items don't match the subtotal, the app asks before sending
the photo for a re-read. The server asks Claude for the items, compares their sum with both the
phone's subtotal and Claude's, and retries with the exact difference when they're off. The app
then says whether the items matched the phone's reading, only Claude's, or neither.

**Splitting.** Each item's cents are divided among the people who had it, with leftover cents
rotating between people. Tax is shared by each person's subtotal, tip by their subtotal of items
that count toward the tip ("no tip on drinks" means nobody pays tip on drinks), and both are rounded
with the largest remainder method. Every person's lines add up to their total, and everyone's totals
add up to the bill. `Splitsy/Models/SplitMath.swift` and `server/lib/split.ts` are the two copies of
this engine; both are tested against `fixtures/split-cases.json`.

**The agent.** The server sends Claude the bill with short ids (`i1`, `p1`) instead of UUIDs, which
it copies far more reliably. Tools validate their input before changing anything and return errors
Claude can act on ("Unknown item id i9. Valid item ids: i1, i2..."). Ambiguous requests ("my friend
had the curry") get one question instead of a guess. Claude's reply is short and has no amounts in it; the
app shows everyone's totals from its own math underneath. Undo restores the bill and the chat
from before the request, and a reply that arrives after you've edited or cleared the bill is
dropped instead of overwriting your changes.

## Evaluation results

`server/evals/cases.ts` holds test conversations with known correct results: duplicate items,
typos, follow-up corrections, new people, tip exclusions, discounts, and ambiguous requests where the
agent should ask. A case passes only if every item, person, tip and tax amount is exactly right and
the reply quotes no amounts except ones already on the bill, like an item's price (totals
are the app's job).

Recorded results (November and December 2026):

| Model and prompt | Cases passed | Items right | Amounts in reply right | Avg time per split | Claude calls | Tokens in / out |
|---|---|---|---|---|---|---|
| Claude Haiku, original prompt | 23/24 (96%) | 126/128 (98%) | 100% | 2.6 s | 2.7 | 6,049 / 378 |
| Claude Sonnet, original prompt | 24/24 (100%) | 128/128 (100%) | 100% | 4.0 s | 3.1 | 6,773 / 292 |
| Claude Haiku, + identical-items rule | 24/24 (100%) | 128/128 (100%) | 100% | 2.5 s | 2.8 | 6,404 / 371 |
| Claude Haiku, current version (26 cases) | 26/26 (100%) | 138/138 (100%) | 100% | 2.5 s | 2.6 | 6,228 / 389 |

Haiku's one miss: given two identical IPAs and "I had an IPA", it left both unassigned instead of
picking one. A rule that identical items are interchangeable fixed it, and Haiku now matches Sonnet's
accuracy at about 38% lower latency, so it's the default.

The first three rows are on the original 24 cases. The last is after totals moved out of Claude's
reply and into the app, with two cases added for discounts and tip exclusions. Run it yourself with
`npm run eval` in `server/`; it writes a summary to `server/evals/summaries/` with the date,
commit and per-case results (no replies), which is the file to commit.

The OCR pipeline has its own benchmark on 24 synthetic receipts; see [Benchmarks](Benchmarks/README.md).

## Running it locally

**Server** (Node 20.6+)

```bash
cd server
npm install
cp .env.example .env        # add ANTHROPIC_API_KEY and SPLITSY_APP_SECRET
npm test                    # offline tests, no key needed
npm run try -- "I had the steak, Sam and Priya split the pancakes, 20% tip"
npm run eval                # runs the eval cases against Claude (costs a few cents)
```

To deploy, import the repo in Vercel with **Root Directory** set to `server`, add the same
variables under Environment Variables, and set a monthly spend limit in the Anthropic Console.
More detail, including how the server is protected, is in [server/README.md](server/README.md).

**iOS app** (iOS 17 or later, Xcode 27)

```bash
cp config/AgentConfig.example.swift Splitsy/Agent/AgentConfig.swift   # gitignored
```

Fill in your server URL and secret, open `Splitsy.xcodeproj` and run. In the Simulator, drag a
receipt photo onto the window and use **From photos**; the document camera needs a real
iPhone. Scanning and splitting work without the server; only the chat box and AI re-reads need it.

**Tests**

```bash
swift test                  # split math, bill model, parser, tilt correction (macOS or Linux)
cd server && npm test       # server, agent loop and API with Claude mocked
```

GitHub Actions runs both on every push. Two workflows only run when started by hand: the paid
evals, and a full iOS app build (it needs a runner with Xcode 27).

## Privacy and limitations

| Data | Where it goes |
|---|---|
| Receipt photo | Read on the iPhone. Uploaded only when the items don't match the printed subtotal **and** you tap "Send photo" (or turned on automatic re-reads). Then it goes, downscaled, with the OCR text, to Splitsy's server and on to Anthropic's API. |
| Item names and prices, people's names, your name, your message, the last few chat messages | Sent to Splitsy's server and Anthropic's API when you use the chat box. |
| Everything else (the bill, the split) | Stays on the phone, and isn't saved when the app closes. |

Splitsy's server doesn't store requests. When something fails it logs what went wrong (the error
type and status), never receipt contents or images. Vercel keeps standard request logs (like IP addresses), and Anthropic processes API
data under its [privacy policy](https://www.anthropic.com/legal/privacy). The only things saved on
the phone are your name and the automatic re-read setting.

**Limitations**

- The scanner is tuned for typical US restaurant receipts, one item per line with the price at
  the end. Very long or multi-column receipts may need manual fixes.
- The OCR benchmark uses synthetic receipts, so its numbers compare pipeline stages rather than
  promising real-world accuracy.
- Bills aren't saved between launches yet.
- The server's shared secret ships inside the app, so it slows down abuse rather than stopping
  it. The details and the plan to replace it are in [server/README.md](server/README.md).

## Project structure

```
Splitsy/            iOS app
  Models/           Bill and SplitMath (the split engine)
  Scanning/         Vision OCR, RowGrouper (tilt), ReceiptParser
  Views/            Items → people → assign → tax & tip → summary
  Agent/            Chat box, server client, AI re-read
server/             Vercel functions
  lib/              agent loop, tools, split engine, validation, rescan
  evals/            eval cases and runner
fixtures/           split cases shared by the Swift and TypeScript tests
config/             example AgentConfig.swift
Tests/              Swift tests (swift test)
Benchmarks/         OCR benchmark and synthetic receipts
```
