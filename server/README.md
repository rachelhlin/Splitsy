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

## Run locally

```bash
cd server
npm install
cp .env.example .env        # add your ANTHROPIC_API_KEY
npm test                    # offline tests, no API key needed
npm run try -- "I had the steak, Sam and Priya split the pancakes, everyone shares the rest"
```

## Deploy to Vercel

1. In Vercel: **Add New → Project**, import this repo, and set **Root Directory** to `server`.
2. Under **Environment Variables**, add `ANTHROPIC_API_KEY` and `SPLITSY_APP_SECRET` (any long random string).
3. Deploy, then put `https://<your-project>.vercel.app/api/agent` and the same secret in the app's `AgentConfig.swift`.
