import { runAgent } from "../lib/agent.js";
import { errorResponse } from "../lib/errors.js";
import { checkSecret, json, rateLimit, readJson } from "../lib/http.js";
import { validateAgentRequest } from "../lib/validate.js";

// POST /api/agent { bill, message, history?, userName? }
export async function POST(request: Request): Promise<Response> {
  const denied = checkSecret(request) ?? rateLimit(request, "agent", 20);
  if (denied) return denied;

  const read = await readJson(request, 256 * 1024);
  if ("error" in read) return read.error;

  try {
    const body = validateAgentRequest(read.body);
    return json(await runAgent(body));
  } catch (error) {
    return errorResponse(error, "agent");
  }
}
