# Splitsy server

Two Vercel functions the iOS app calls. See the [main README](../README.md) for how they fit in.

| Endpoint | Body | Returns |
|---|---|---|
| `POST /api/agent` | `{ bill, message, history?, userName? }` | `{ bill, reply, actions, split, stats }` |
| `POST /api/rescan` | `{ image, mediaType, ocrRows? }` | `{ items, subtotal, tax, total, verified, attempts, discrepancy, stats }` |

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
| `lib/reply.ts` | Replaces replies that quote amounts the code didn't calculate |
| `lib/rescan.ts` | Claude reading a receipt photo, with the subtotal check and retries |
| `lib/validate.ts` | Request validation and limits |
| `lib/http.ts`, `lib/errors.ts` | Auth, body limits, rate limiting, error responses |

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
