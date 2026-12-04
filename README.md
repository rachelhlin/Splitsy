# Splitsy

An iOS app for splitting a group bill. Scan the receipt, say who had what in plain English, and
everyone gets an exact total, with tax and tip split in proportion to what they ordered.

<!-- Demo: record with Simulator > File > Record Screen, convert with Gifski, save as docs/demo.gif, then uncomment:
<p align="center"><img src="docs/demo.gif" alt="Scanning a receipt and splitting it by describing who had what" width="300"></p>
-->

<!-- Screenshots: save real captures to docs/screenshots/ and add them here -->

## What's interesting about it

- **Native iOS app in Swift and SwiftUI**, with a five-screen flow built on one observable `Bill` model.
- **On-device OCR with Apple Vision.** Receipts are read on the phone. Photos taken at an angle are
  corrected by measuring the text's tilt and leveling each line, so prices stay matched to their items.
- **Self-checking scans.** The receipt's printed subtotal is the answer key. If the parsed items don't
  add up to it, the app offers to have Claude re-read the photo, and the server checks Claude's answer
  against the same subtotal, telling it exactly how far off it is when it isn't right.
- **An agent that changes data but never does math.** Claude gets the bill and five tools
  (`add_people`, `set_assignments`, `set_tip`, `set_tax`, `get_split`) and loops until the split is done.
  Every amount comes from code; a reply that quotes an amount the code didn't calculate is replaced.
- **Deterministic money math.** All splitting is done in whole cents with a documented rounding rule,
  implemented identically in Swift and TypeScript and tested against the same fixture file.
- **Evaluation-driven decisions.** A set of test conversations with known answers picked the model and
  caught a prompt bug before users did.

## How it works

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
the photo for a re-read.

**Splitting.** Each item's cents are divided among the people who had it, with leftover cents
rotating between people. Tax is shared by each person's subtotal, tip by their subtotal of items
that count toward the tip ("no tip on drinks" means nobody pays tip on drinks), and both are rounded
with the largest remainder method. Every person's lines add up to their total, and everyone's totals
add up to the bill. `Splitsy/Models/SplitMath.swift` and `server/lib/split.ts` are the two copies of
this engine; both are tested against `fixtures/split-cases.json`.

**The agent.** The server sends Claude the bill with short ids (`i1`, `p1`) instead of UUIDs, which
it copies far more reliably. Tools validate their input before changing anything and return errors
Claude can act on ("Unknown item id i9. Valid item ids: i1, i2..."). Ambiguous requests ("my friend
had the curry") get one question instead of a guess. The app shows everyone's totals from its own math
under Claude's reply, and Undo restores the bill from before the request.

## Evaluation

`server/evals/cases.ts` holds test conversations with known correct results: duplicate items,
typos, follow-up corrections, new people, tip exclusions, discounts, and ambiguous requests where the
agent should ask. A case passes only if every item, person, tip and tax amount is exactly right and
the reply quotes no wrong amounts.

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
`npm run eval` in `server/`.

The OCR pipeline has its own benchmark on 24 synthetic receipts; see [Benchmarks](Benchmarks/README.md).

## Privacy

| Data | Where it goes |
|---|---|
| Receipt photo | Read on the iPhone. Uploaded only when the items don't match the printed subtotal **and** you tap "Send photo" (or turned on automatic re-reads). Then it goes, downscaled, with the OCR text, to Splitsy's server and on to Anthropic's API. |
| Item names and prices, people's names, your name, your message, the last few chat messages | Sent to Splitsy's server and Anthropic's API when you use the chat box. |
| Everything else (the bill, the split) | Stays on the phone, and isn't saved when the app closes. |

Splitsy's server doesn't store requests. When something fails it logs what went wrong (the error
type and status), never receipt contents or images. Vercel keeps standard request logs (like IP addresses), and Anthropic processes API
data under its [privacy policy](https://www.anthropic.com/legal/privacy). The only things saved on
the phone are your name and the automatic re-read setting.

## Security

The app authenticates to the server with a shared secret (`x-splitsy-secret`). Because that secret
ships inside the app, anyone who extracts it can call the server, so it's a speed bump rather than real
authentication. The server limits the damage: it refuses all requests if no secret is configured,
validates every field and caps request sizes, limits each client to 20 agent and 6 rescan requests a
minute (per server instance), caps Claude calls per request, and times out slow ones. The real
spending cap is the monthly limit you set in the Anthropic Console. Replacing the shared secret with
Apple's App Attest is the next step for a public release.

## Running it

**Server** (Node 20.6+)

```bash
cd server
npm install
cp .env.example .env        # add ANTHROPIC_API_KEY and SPLITSY_APP_SECRET
npm test                    # offline tests, no key needed
npm run try -- "I had the steak, Sam and Priya split the pancakes, 20% tip"
npm run eval                # runs the eval cases against Claude (costs a few cents)
```

To deploy, import the repo in Vercel with **Root Directory** set to `server` and add the same
variables under Environment Variables. Set a monthly spend limit in the Anthropic Console.

**iOS app** (iOS 17 or later; the project was created with Xcode 27 and uses its newer project format)

1. Create `Splitsy/Agent/AgentConfig.swift` (it's gitignored):
   ```swift
   import Foundation

   enum AgentConfig {
       static let endpoint = URL(string: "https://<your-project>.vercel.app/api/agent")!
       static let appSecret = "<same value as SPLITSY_APP_SECRET>"
   }
   ```
2. Open `Splitsy.xcodeproj` and run. In the Simulator, drag a receipt photo onto the window and use
   **From photos**; the document camera needs a real iPhone.

Scanning and splitting work without the server; only the chat box and AI re-reads need it.

**Tests**

```bash
swift test                  # split math, parser, tilt correction (macOS or Linux)
cd server && npm test       # server, agent loop and API with Claude mocked
```

GitHub Actions runs both on every push. The paid evals only run when started by hand.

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
Tests/              Swift tests (swift test)
Benchmarks/         OCR benchmark and synthetic receipts
```
