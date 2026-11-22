import { type AgentRequest, runAgent } from "../lib/agent.js";

// POST /api/agent  —  { bill, message, history?, userName? }  →  { bill, reply, actions }
export async function POST(request: Request): Promise<Response> {
  // A shared secret the app sends, so strangers can't run up your API bill.
  const secret = process.env.SPLITSY_APP_SECRET;
  if (secret && request.headers.get("x-splitsy-secret") !== secret) {
    return json({ error: "Unauthorized" }, 401);
  }

  let body: AgentRequest;
  try {
    body = await request.json();
  } catch {
    return json({ error: "The request body must be JSON." }, 400);
  }

  const problem = validate(body);
  if (problem) return json({ error: problem }, 400);

  try {
    return json(await runAgent(body));
  } catch (error) {
    console.error(error);
    return json({ error: "The assistant couldn't finish. Please try again." }, 500);
  }
}

function validate(body: AgentRequest): string | null {
  if (!body || typeof body !== "object") return "Missing request body.";
  if (typeof body.message !== "string" || !body.message.trim()) return "Say what everyone had.";
  if (body.message.length > 1000) return "That message is too long.";
  const bill = body.bill;
  if (!bill || !Array.isArray(bill.items) || !Array.isArray(bill.people)) return "Missing bill.";
  if (bill.items.length > 100 || bill.people.length > 30) return "That bill is too big.";
  return null;
}

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
