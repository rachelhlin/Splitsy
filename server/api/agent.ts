import { type AgentRequest, runAgent } from "../lib/agent.js";
import { checkSecret, json, readJson } from "../lib/http.js";

// POST /api/agent { bill, message, history?, userName? }
export async function POST(request: Request): Promise<Response> {
  const denied = checkSecret(request);
  if (denied) return denied;

  const body = await readJson<AgentRequest>(request);
  if (!body) return json({ error: "The request body must be JSON." }, 400);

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
  if (typeof body !== "object") return "Missing request body.";
  if (typeof body.message !== "string" || !body.message.trim()) return "Say what everyone had.";
  if (body.message.length > 1000) return "That message is too long.";
  const bill = body.bill;
  if (!bill || !Array.isArray(bill.items) || !Array.isArray(bill.people)) return "Missing bill.";
  if (bill.items.length > 100 || bill.people.length > 30) return "That bill is too big.";
  return null;
}
