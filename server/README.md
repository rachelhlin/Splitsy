# Splitsy server

The AI agent behind Splitsy's "who had what?" box. The app sends the bill and a message like
*"I had the steak, Sam and Priya split the pancakes, 20% tip but not on drinks"*. Claude
calls tools to update the bill, and the server sends back the new bill and a short reply.

```
iPhone app ──(bill + message)──▶ POST /api/agent ──▶ Claude (tool calling)
           ◀──(new bill + reply)──     │  add_people · set_assignments · set_tip · set_tax · get_split
                                       └─ loops until Claude stops calling tools
```

**Design notes**
- **Claude decides who had what. Code does all the math.** The `get_split` tool returns exact totals (whole-cent math, leftover pennies distributed) and Claude quotes them.
- **Short ids.** Claude sees `i1` / `p1` instead of UUIDs and the server maps them back, which keeps it from copying ids wrong.
- **Errors go back to Claude.** A bad id returns a tool error listing the valid ids, so Claude can fix its call. Assignments are validated before anything changes.

## Self-checking receipt scans

`POST /api/rescan` is called when the phone's OCR doesn't add up to the receipt's printed subtotal.
Claude reads the photo and returns items through a forced `submit_receipt` tool call. The server
then checks the answer: if the items don't add up to the subtotal, it tells Claude how far off it is
("your items add up to $81.00, but the subtotal is $84.24") and asks it to look again, up to 3 times.
This defaults to Sonnet for accuracy; set `RESCAN_MODEL` to change it.

## Run locally

```bash
cd server
npm install
cp .env.example .env        # add your ANTHROPIC_API_KEY
npm test                    # offline tests, no API key needed
npm run try -- "I had the steak, Sam and Priya split the pancakes, everyone shares the rest"
```

## Evals

`evals/cases.ts` has 24 test cases with known correct answers: shared items, duplicate items,
new people, typos, tip exclusions, follow-up corrections, and ambiguous messages where the
agent should ask instead of guessing. `npm run eval` runs them all against the real model and scores:

- **Cases passed**: every item, person, tip and tax exactly right
- **Item accuracy**: individual items assigned correctly
- **Totals in reply right**: any total Claude quotes matches the real split
- **Speed and tokens** per split

```bash
npm run eval                                 # default model
npm run eval -- --model claude-sonnet-5-5    # compare models
npm run eval -- --runs 3                     # check consistency
npm run eval -- --check                      # validate the cases, no API calls
```

## Deploy to Vercel

1. In Vercel: **Add New → Project**, import this repo, and set **Root Directory** to `server`.
2. Under **Environment Variables**, add `ANTHROPIC_API_KEY` and `SPLITSY_APP_SECRET` (any long random string).
3. Deploy, then put `https://<your-project>.vercel.app/api/agent` and the same secret in the app's `AgentConfig.swift`.
