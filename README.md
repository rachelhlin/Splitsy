# Splitsy

**Scan a receipt, say who had what, and Splitsy does the math.**

An iOS app that splits group bills. It reads receipts with on-device OCR, and an AI agent turns
messages like *"I had the steak, Sam and Priya split the pancakes, 20% tip but not on drinks"*
into item-by-item assignments, with tax and tip split fairly.

<p align="center">
  <img src="docs/demo.gif" alt="Scanning a receipt and splitting it by describing who had what" width="300">
</p>

## Features

- **Receipt scanning** with Apple Vision, entirely on-device. It corrects for tilted photos so prices stay on the right line, and warns you when the items don't add up to the printed subtotal.
- **Natural-language splitting.** Describe who had what in plain English. The agent adds new people, splits shared items, handles typos and abbreviations, and asks when something is ambiguous.
- **Fair math.** Tax and tip are split by each person's share of the subtotal, and rounding is done so everyone's totals add up to the bill exactly.
- **Undo** for anything the agent changes, plus a text summary to share in the group chat.

## How the agent works

```mermaid
flowchart LR
    A[iPhone app<br/>SwiftUI] -- bill + message --> B[Vercel function<br/>TypeScript]
    B -- tools --> C[Claude]
    C -- tool calls --> B
    B -- updated bill + reply --> A
```

The app sends the current bill and the user's message to a serverless function. Claude gets five
tools: `add_people`, `set_assignments`, `set_tip`, `set_tax` and `get_split`. It calls them in a loop
until the split is done, then replies with everyone's totals.

**Design decisions**

- **Claude decides who had what; code does all the math.** Language models make arithmetic mistakes, so Claude never calculates money. `get_split` returns exact totals from whole-cent math, and Claude quotes them.
- **Short ids.** Claude sees `i1` and `p1` instead of UUIDs, and the server maps them back. This prevents copying errors.
- **Errors go back to Claude.** A bad id returns an error listing the valid ids, so the agent can correct itself. Every assignment is validated before anything changes, so a mistake never leaves the bill half-updated.
- **Ask, don't guess.** When a message is ambiguous ("my friend had the curry"), the agent does everything else and asks one short question.

## Evaluation

The agent is tested against **24 cases** with known correct answers: duplicate items, typos, new
people, tip exclusions, follow-up corrections, and ambiguous requests where it should ask instead
of guessing. A case passes only if every item, person, tip and tax amount is exactly right.

| Model | Cases passed | Item accuracy | Totals quoted correctly | Avg latency |
|---|---|---|---|---|
| Claude Haiku (initial prompt) | 23/24 (96%) | 98% | 100% | 2.6s |
| Claude Sonnet | 24/24 (100%) | 100% | 100% | 4.0s |
| **Claude Haiku (after fix)** | **?/24 (?%)** | **?%** | **?%** | **?s** |

Haiku's one failure: given two identical IPAs and *"I had an IPA,"* it left both unassigned rather
than pick one. A prompt rule that identical items are interchangeable fixed it. Splitsy uses Haiku
because it matches Sonnet's accuracy at about 35% lower latency.

## Tech stack

| Layer | Tech |
|---|---|
| iOS app | Swift, SwiftUI, Observation, Apple Vision (OCR), VisionKit (document camera) |
| Backend | TypeScript, Vercel Functions, Anthropic SDK (Claude tool calling) |
| Testing | Node test runner, 24-case LLM evaluation suite |

## Project structure

```
Splitsy/            iOS app
  Models/           Bill, people, items, split math
  Scanning/         Vision OCR, tilt correction, receipt parsing
  Views/            Scan → people → assign → tax & tip → summary
  Agent/            Chat box, API client, request/response models
server/             Vercel backend
  lib/agent.ts      Agent loop and system prompt
  lib/tools.ts      Tools Claude can call
  lib/bill.ts       Money math
  evals/            Evaluation cases and runner
```

## Running it

**Server** (see [`server/README.md`](server/README.md) for details)

```bash
cd server
npm install
cp .env.example .env    # add your ANTHROPIC_API_KEY
npm test                # offline unit tests
npm run eval            # run the evaluation set
```

Deploy to Vercel with **Root Directory** set to `server`, and add `ANTHROPIC_API_KEY` and `SPLITSY_APP_SECRET` as environment variables.

**iOS app**

1. Open `Splitsy.xcodeproj` in Xcode (iOS 17 or later).
2. Create `Splitsy/Agent/AgentConfig.swift` with your server URL and secret (it's gitignored):
   ```swift
   import Foundation

   enum AgentConfig {
       static let endpoint = URL(string: "https://<your-project>.vercel.app/api/agent")!
       static let appSecret = "<same as SPLITSY_APP_SECRET>"
   }
   ```
3. Run with **⌘R**. The document camera needs a real iPhone; in the Simulator, use **From photos**.
