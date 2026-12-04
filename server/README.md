# Splitsy server

Two Vercel functions the iOS app calls. See the [main README](../README.md) for how they fit in.

| Endpoint | Body | Returns |
|---|---|---|
| `POST /api/agent` | `{ bill, message, history?, userName? }` | `{ bill, reply, actions, split, stats }` |
| `POST /api/rescan` | `{ image, mediaType, ocrRows?, ocrSubtotal? }` | `{ items, subtotal, tax, total, reconciled, check, claudeSubtotal, discrepancy, attempts, timedOut, stats }` |

Both need the `x-splitsy-secret` header. Errors come back as `{ "error": "..." }` with a status the
app turns into a message: 400 bad input, 401 wrong secret, 413 too large, 429 rate limited (with
`Retry-After`), 503 not configured or Claude busy, 504 timed out.

## Files

| File | What it does |
|---|---|
| `lib/agent.ts` | Agent loop and system prompt |
| `lib/tools.ts` | The tools Claude can call, with input checks |
| `lib/split.ts` | Cent-exact split engine (same as `Splitsy/Models/SplitMath.swift`) |
| `lib/bill.ts` | Wire format and money conversion |
| `lib/reply.ts` | Removes sentences from Claude's reply that quote an amount not on the bill (item prices, tax and a fixed tip are fine); the app shows totals itself |
| `lib/deadline.ts` | One time budget per request, shared by every Claude call and retry |
| `lib/rescan.ts` | Claude reading a receipt photo, with the subtotal check and retries |
| `lib/validate.ts` | Request validation and limits |
| `lib/http.ts`, `lib/errors.ts` | Auth, body limits, rate limiting, error responses |

## Rescan check

`ocrSubtotal` is the subtotal the phone read. `check` says what Claude's items were compared with:

| `check` | Meaning |
|---|---|
| `matches-phone` | Items add up to the phone's subtotal (two independent readings agree) |
| `matches-claude` | No phone subtotal was sent; items add up to the subtotal Claude read |
| `readings-disagree` | Items add up to Claude's subtotal but not the phone's |
| `off` | Items don't add up to either; `discrepancy` is how far off |
| `none` | No subtotal to check against |

`reconciled` is true only for the first two. Reconciled isn't proof the items are right, since
both readings could be wrong the same way, so the app still shows the receipt for checking.

## Security

The app authenticates to the server with a shared secret (`x-splitsy-secret`). Because that secret
ships inside the app, anyone who extracts it can call the server, so it's a speed bump rather than real
authentication. The server limits the damage: it refuses all requests if no secret is configured,
validates every field and caps request sizes, limits each client to 20 agent and 6 rescan requests a
minute (per server instance), caps Claude calls per request, and times out slow ones. The real
spending cap is the monthly limit you set in the Anthropic Console. Replacing the shared secret with
Apple's App Attest is the next step for a public release.

## Time limits

Each request has a 50 second budget (`lib/deadline.ts`). Every Claude call gets the smaller of
25 seconds and what's left, retries only if there's time for another full call, and is aborted
when the budget runs out. If some work was done, the response comes back with `timedOut: true`
instead of an error.

## Environment

See `.env.example`. `SPLITSY_APP_SECRET` is required: without it every request is refused.

## Commands

```bash
npm test             # offline tests (Claude mocked)
npm run typecheck
npm run try -- "..." # one real request against the brunch receipt
npm run eval         # eval cases against the real model (--model, --runs, --only, --check)
npm run fixtures     # regenerate ../fixtures/split-cases.json (only when changing the math)
```
