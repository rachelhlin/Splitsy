import Anthropic from "@anthropic-ai/sdk";
import { createClient } from "./agent.js";
import { dollars, toCents } from "./bill.js";
import { LIMITS } from "./validate.js";

// sonnet is noticeably better at reading receipts, and this only runs once per scan
export const DEFAULT_RESCAN_MODEL = "claude-sonnet-5-5";
const MAX_ATTEMPTS = 3;

export interface RescanRequest {
  // base64 jpeg/png
  image: string;
  mediaType: "image/jpeg" | "image/png";
  // phone OCR text, used as a hint
  ocrRows?: string[];
}

export interface RescanResponse {
  items: { name: string; price: string }[];
  subtotal: string | null;
  tax: string | null;
  total: string | null;
  // items add up to the printed subtotal
  verified: boolean;
  // > 1 means it had to correct itself
  attempts: number;
  // subtotal minus item sum, if still off
  discrepancy: string | null;
  stats: { inputTokens: number; outputTokens: number; model: string };
}

const receiptTool: Anthropic.Tool = {
  name: "submit_receipt",
  description: "Submit every priced line item on the receipt, plus the printed subtotal, tax and total.",
  input_schema: {
    type: "object",
    properties: {
      items: {
        type: "array",
        items: {
          type: "object",
          properties: {
            name: { type: "string", description: "Item name as printed, without a leading quantity." },
            price: { type: "number", description: "The line's total price in dollars. Negative for discounts and coupons." },
          },
          required: ["name", "price"],
        },
      },
      subtotal: { type: ["number", "null"], description: "Printed subtotal, or null if there isn't one." },
      tax: { type: ["number", "null"], description: "Printed tax, or null if there isn't one." },
      total: { type: ["number", "null"], description: "Printed total, or null if there isn't one." },
    },
    required: ["items", "subtotal", "tax", "total"],
  },
};

function instructions(ocrRows: string[]): string {
  const hint = ocrRows.length
    ? `\n\nThe phone's own OCR read the lines below. Its prices may be attached to the wrong item if the photo is tilted, but the text can help with blurry words:\n${ocrRows.join("\n")}`
    : "";
  return `Read this receipt and submit every line item with submit_receipt.

- One item per printed price. A modifier with its own price (e.g. "Berries & Cream  $12.00") is its own item; a modifier with no price is not.
- Include fees, surcharges and service charges as items, and discounts or coupons as negative items, because they're part of the subtotal.
- Don't include subtotal, tax, tip, total, payment, card or change lines as items.
- Use each line's total price ("2 Coffee  8.00" has price 8.00).
- Match each price to the item on the same printed line. If the photo is tilted, follow the line across carefully.${hint}`;
}

interface Parsed {
  items: { name: string; cents: number }[];
  subtotal: number | null;
  tax: number | null;
  total: number | null;
}

// drop anything malformed
export function parse(input: unknown): Parsed {
  const raw = (typeof input === "object" && input !== null ? input : {}) as Record<string, unknown>;
  const money = (v: unknown) =>
    typeof v === "number" && Number.isFinite(v) && Math.abs(v) * 100 <= LIMITS.maxMoneyCents ? toCents(v) : null;
  const items = Array.isArray(raw.items) ? raw.items.slice(0, LIMITS.items) : [];
  return {
    items: items
      .map((it) => {
        const item = (typeof it === "object" && it !== null ? it : {}) as Record<string, unknown>;
        const name = typeof item.name === "string" ? item.name.trim().slice(0, LIMITS.itemNameLength) : "";
        return { name, cents: money(item.price) };
      })
      .filter((it): it is { name: string; cents: number } => it.name !== "" && it.cents !== null && it.cents !== 0),
    subtotal: money(raw.subtotal),
    tax: money(raw.tax),
    total: money(raw.total),
  };
}

export function check(p: Parsed): { ok: boolean; canCheck: boolean; off: number; feedback: string } {
  const sum = p.items.reduce((s, it) => s + it.cents, 0);
  if (p.subtotal !== null) {
    const off = p.subtotal - sum;
    return {
      ok: off === 0,
      canCheck: true,
      off,
      feedback: `Your items add up to $${dollars(sum)}, but the printed subtotal is $${dollars(p.subtotal)} (off by $${dollars(Math.abs(off))}). Look at the receipt again for a missed line, a misread digit, or a price matched to the wrong item, then submit the corrected receipt.`,
    };
  }
  if (p.tax !== null && p.total !== null) {
    const off = p.total - p.tax - sum;
    return {
      ok: off === 0,
      canCheck: true,
      off,
      feedback: `Your items plus tax come to $${dollars(sum + p.tax)}, but the printed total is $${dollars(p.total)} (off by $${dollars(Math.abs(off))}). Look again and submit the corrected receipt.`,
    };
  }
  return { ok: false, canCheck: false, off: 0, feedback: "" };
}

// if the items don't match the subtotal, tell Claude how far off it is and let it look again
export async function rescanReceipt(
  request: RescanRequest,
  client: Pick<Anthropic, "messages"> = createClient(),
  model: string = process.env.RESCAN_MODEL || DEFAULT_RESCAN_MODEL,
): Promise<RescanResponse> {
  const messages: Anthropic.MessageParam[] = [
    {
      role: "user",
      content: [
        { type: "image", source: { type: "base64", media_type: request.mediaType, data: request.image } },
        { type: "text", text: instructions(request.ocrRows ?? []) },
      ],
    },
  ];

  const stats = { inputTokens: 0, outputTokens: 0, model };
  let best: Parsed | null = null;
  let bestOff = Infinity;
  let verified = false;
  let attempts = 0;

  while (attempts < MAX_ATTEMPTS) {
    attempts++;
    const response = await client.messages.create({
      model,
      max_tokens: 4096,
      tools: [receiptTool],
      tool_choice: { type: "tool", name: "submit_receipt" },
      messages,
    });
    stats.inputTokens += response.usage?.input_tokens ?? 0;
    stats.outputTokens += response.usage?.output_tokens ?? 0;

    const call = response.content.find((b): b is Anthropic.ToolUseBlock => b.type === "tool_use");
    // hit max_tokens, so the list is incomplete
    if (!call || response.stop_reason === "max_tokens") break;

    const reading = parse(call.input);
    const result = check(reading);
    // keep the closest attempt
    if (best === null || Math.abs(result.off) < bestOff) {
      best = reading;
      bestOff = Math.abs(result.off);
    }
    if (result.ok) {
      verified = true;
      break;
    }
    if (!result.canCheck) break; // no printed totals to check

    messages.push({ role: "assistant", content: response.content });
    messages.push({
      role: "user",
      content: [{ type: "tool_result", tool_use_id: call.id, content: result.feedback, is_error: true }],
    });
  }

  if (!best) throw new Error("Claude didn't return a receipt.");
  const final = check(best);
  const orNull = (c: number | null) => (c === null ? null : dollars(c));
  return {
    items: best.items.map((it) => ({ name: it.name, price: dollars(it.cents) })),
    subtotal: orNull(best.subtotal),
    tax: orNull(best.tax),
    total: orNull(best.total),
    verified,
    attempts,
    discrepancy: final.canCheck && !verified ? dollars(final.off) : null,
    stats,
  };
}
