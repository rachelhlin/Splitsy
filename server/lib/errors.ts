import Anthropic from "@anthropic-ai/sdk";
import { json } from "./http.js";
import { ValidationError } from "./validate.js";

// only logs error type/status, never request contents
export function errorResponse(error: unknown, what: string): Response {
  if (error instanceof ValidationError) return json({ error: error.message }, 400);

  if (error instanceof Anthropic.APIConnectionTimeoutError || error instanceof Anthropic.APIUserAbortError) {
    log(what, "timeout");
    return json({ error: "The assistant took too long. Please try again." }, 504);
  }
  if (error instanceof Anthropic.APIError) {
    const status = error.status ?? 0;
    log(what, `${error.constructor.name} ${status}`, error.requestID);
    if (status === 429 || status === 529 || status >= 500) {
      return json({ error: "The assistant is busy right now. Please try again in a minute." }, 503);
    }
    // 4xx from Anthropic means our config is wrong (key, model name)
    return json({ error: "The assistant isn't available right now." }, 502);
  }
  log(what, error instanceof Error ? error.message : "unknown error");
  return json({ error: "Something went wrong. Please try again." }, 500);
}

function log(what: string, detail: string, requestId?: string | null) {
  console.error(`${what} failed: ${detail}${requestId ? ` (request ${requestId})` : ""}`);
}
