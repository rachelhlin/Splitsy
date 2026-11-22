import Anthropic from "@anthropic-ai/sdk";
import { type WireBill, fromWire, toWire } from "./bill.js";
import { BillSession, ToolError, tools } from "./tools.js";

export const DEFAULT_MODEL = "claude-haiku-5-5";
const MAX_STEPS = 10;

export interface ChatTurn {
  role: "user" | "assistant";
  text: string;
}

export interface AgentRequest {
  bill: WireBill;
  message: string;
  /** Earlier messages in this conversation, so follow-up answers make sense. */
  history?: ChatTurn[];
  /** Who is typing, so "I" and "me" can be resolved. */
  userName?: string;
}

export interface AgentResponse {
  bill: WireBill;
  reply: string;
  /** Plain-English list of what changed, shown in the app. */
  actions: string[];
  /** For evals and cost tracking. The app ignores this. */
  stats: { steps: number; inputTokens: number; outputTokens: number; model: string };
}

const SYSTEM_PROMPT = `You are the bill-splitting assistant inside Splitsy, an iPhone app. The user describes who had what, and you update the bill with your tools.

How to work:
- Use the item ids (i1, i2...) and person ids (p1, p2...) from the bill. If someone is mentioned who isn't on the bill, add them with add_people first.
- "We split", "shared" or "everyone had" means list every person on that item. "Everyone" means everyone on the bill.
- Receipt names are abbreviated. Match what the user says to the closest item ("the pancakes" means "Souffle Pancakes").
- Identical items (two "IPA" lines) are interchangeable. If someone had one, assign them either one; it doesn't matter which. Only ask about copies nobody claimed.
- Fees and surcharges (service charge, card surcharge) belong to everyone unless the user says otherwise.
- Only change the tip or tax if the user mentions them.
- If something is genuinely ambiguous, such as two similar items, an unclear "they", or a person you can't identify, do everything else, leave that item unassigned, and ask one short question.
- Never do arithmetic yourself. Call get_split before your final reply and quote its numbers exactly.

Your final reply is shown in a small box on a phone. Keep it short: one line per person with their total (e.g. "Rachel $41.12"), then a question if you need one. No markdown headers or bold.`;

/** Runs the agent loop: Claude calls tools until the bill is updated, then replies. */
export async function runAgent(
  request: AgentRequest,
  client: Pick<Anthropic, "messages"> = new Anthropic(),
  model: string = process.env.AGENT_MODEL || DEFAULT_MODEL,
): Promise<AgentResponse> {
  const session = new BillSession(fromWire(request.bill));

  const who = request.userName
    ? `The person typing is ${request.userName}. "I" and "me" mean ${request.userName}.`
    : `You don't know the name of the person typing. If they say "I" or "me", ask for their name.`;

  const messages: Anthropic.MessageParam[] = [
    ...cleanHistory(request.history ?? []),
    {
      role: "user",
      content: `Current bill:\n${JSON.stringify(session.view(), null, 1)}\n\n${who}\n\nRequest: ${request.message}`,
    },
  ];

  let reply = "";
  const stats = { steps: 0, inputTokens: 0, outputTokens: 0, model };
  for (let step = 0; step < MAX_STEPS; step++) {
    const response = await client.messages.create({
      model,
      max_tokens: 1024,
      system: SYSTEM_PROMPT,
      tools,
      messages,
    });
    stats.steps++;
    stats.inputTokens += response.usage?.input_tokens ?? 0;
    stats.outputTokens += response.usage?.output_tokens ?? 0;
    messages.push({ role: "assistant", content: response.content });

    if (response.stop_reason !== "tool_use") {
      reply = response.content
        .filter((block): block is Anthropic.TextBlock => block.type === "text")
        .map((block) => block.text)
        .join("\n")
        .trim();
      break;
    }

    const results: Anthropic.ToolResultBlockParam[] = response.content
      .filter((block): block is Anthropic.ToolUseBlock => block.type === "tool_use")
      .map((call) => {
        try {
          const output = session.run(call.name, call.input as Record<string, unknown>);
          return { type: "tool_result", tool_use_id: call.id, content: JSON.stringify(output) };
        } catch (error) {
          // Tell Claude what went wrong so it can fix the call and try again.
          const message = error instanceof ToolError ? error.message : "That tool call failed.";
          if (!(error instanceof ToolError)) console.error(error);
          return { type: "tool_result", tool_use_id: call.id, content: message, is_error: true };
        }
      });
    messages.push({ role: "user", content: results });
  }

  return {
    bill: toWire(session.bill),
    reply: reply || "I updated what I could, but couldn't finish. Check the assignments below.",
    actions: session.actions,
    stats,
  };
}

/** The API needs turns that alternate user/assistant and start with the user. */
function cleanHistory(history: ChatTurn[]): Anthropic.MessageParam[] {
  const turns = history
    .filter((t) => (t.role === "user" || t.role === "assistant") && t.text?.trim())
    .slice(-10);
  while (turns.length > 0 && turns[0].role !== "user") turns.shift();
  // The new request is a user turn, so history has to end with the assistant.
  while (turns.length > 0 && turns[turns.length - 1].role !== "assistant") turns.pop();

  const merged: Anthropic.MessageParam[] = [];
  for (const turn of turns) {
    const last = merged[merged.length - 1];
    if (last && last.role === turn.role) last.content = `${last.content}\n${turn.text}`;
    else merged.push({ role: turn.role, content: turn.text });
  }
  return merged;
}
