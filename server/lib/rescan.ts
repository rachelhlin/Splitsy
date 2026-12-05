import Anthropic from "@anthropic-ai/sdk";
import { createClient } from "./agent.js";
import { Deadline, isDeadlineError } from "./deadline.js";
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
  // subtotal the phone's OCR read, used as an independent check on Claude's reading
  ocrSubtotal?: string;
}

// what the items were checked against:
//   matches-phone     items add up to the subtotal the phone read (independent of Claude)
//   matches-claude    items add up to Claude's subtotal; the phone didn't read one
//   readings-disagree items match Claude's subtotal, but the phone read a different one
//   off               items don't add up to either reading
//   none              no subtotal or total printed to check against
export type SubtotalCheck = "matches-phone" | "matches-claude" | "readings-disagree" | "off" | "none";

export interface RescanResponse {
  items: { name: string; price: string }[];
  subtotal: string | null;
  tax: string | null;
  total: string | null;
  // adding up proves the list is consistent with a subtotal reading, not that every
  // item is right (two wrong prices can cancel out)
  reconciled: boolean;
  // same as reconciled; app builds from before December 2026 read this name
  verified: boolean;
  check: SubtotalCheck;
  // Claude's own reading, so the app can show both when they disagree
  claudeSubtotal: string | null;
  // subtotal minus item sum, when not reconciled
  discrepancy: string | null;
  // > 1 means it had to correct itself
  attempts: number;
  // ran out of time before reconciling
  timedOut: boolean;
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
- Include fees, surcharges and service charges listed above the subtotal as items, and discounts or coupons as negative items, because they're part of the subtotal. A gratuity or service charge printed after the subtotal isn't an item.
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

interface Checked {
  check: SubtotalCheck;
  // the subtotal the app should keep
  subtotal: number | null;
  off: number;
  feedback: string;
}

const RANK: Record<SubtotalCheck, number> = {
  "matches-phone": 0, "matches-claude": 1, "readings-disagree": 2, off: 3, none: 4,
};

export function check(p: Parsed, ocrSubtotal: number | null): Checked {
  const sum = p.items.reduce((s, it) => s + it.cents, 0);
  const claude = p.subtotal;

  if (ocrSubtotal !== null && sum === ocrSubtotal) {
    return { check: "matches-phone", subtotal: ocrSubtotal, off: 0, feedback: "" };
  }
  if (claude !== null && sum === claude) {
    if (ocrSubtotal === null) return { check: "matches-claude", subtotal: claude, off: 0, feedback: "" };
    return {
      check: "readings-disagree",
      // keep the phone's reading so the app keeps warning until someone checks
      subtotal: ocrSubtotal,
      off: ocrSubtotal - sum,
      feedback: `Your items add up to your subtotal of $${dollars(claude)}, but the phone read the printed subtotal as $${dollars(ocrSubtotal)}. One of the readings is wrong. Look at the subtotal line and every price again, then submit the corrected receipt.`,
    };
  }
  const target = claude ?? ocrSubtotal;
  if (target !== null) {
    const other = claude !== null && ocrSubtotal !== null && claude !== ocrSubtotal ? ` (the phone read $${dollars(ocrSubtotal)})` : "";
    return {
      check: "off",
      subtotal: target,
      off: target - sum,
      feedback: `Your items add up to $${dollars(sum)}, but the printed subtotal is $${dollars(target)}${other}, off by $${dollars(Math.abs(target - sum))}. Look at the receipt again for a missed line, a misread digit, or a price matched to the wrong item, then submit the corrected receipt.`,
    };
  }
  if (p.tax !== null && p.total !== null) {
    const off = p.total - p.tax - sum;
    if (off === 0) return { check: "matches-claude", subtotal: null, off: 0, feedback: "" };
    return {
      check: "off",
      subtotal: null,
      off,
      feedback: `Your items plus tax come to $${dollars(sum + p.tax)}, but the printed total is $${dollars(p.total)}, off by $${dollars(Math.abs(off))}. Look again and submit the corrected receipt.`,
    };
  }
  return { check: "none", subtotal: null, off: 0, feedback: "" };
}

// if the items don't match the subtotal, tell Claude how far off it is and let it look again
export async function rescanReceipt(
  request: RescanRequest,
  client: Pick<Anthropic, "messages"> = createClient(),
  model: string = process.env.RESCAN_MODEL || DEFAULT_RESCAN_MODEL,
  deadline: Deadline = new Deadline(),
): Promise<RescanResponse> {
  const ocrSubtotal = request.ocrSubtotal ? toCents(request.ocrSubtotal) : null;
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
  let best: { reading: Parsed; result: Checked } | null = null;
  let attempts = 0;
  let timedOut = false;

  while (attempts < MAX_ATTEMPTS) {
    // a reading takes a while; don't start one that can't finish
    if (deadline.remaining() < 8_000) {
      timedOut = true;
      break;
    }
    attempts++;
    let response: Anthropic.Message;
    try {
      response = await client.messages.create(
        { model, max_tokens: 4096, tools: [receiptTool], tool_choice: { type: "tool", name: "submit_receipt" }, messages },
        deadline.callOptions(),
      );
    } catch (error) {
      // out of time: return the best reading so far, if there is one
      if (isDeadlineError(error) && best) {
        timedOut = true;
        break;
      }
      throw error;
    }
    stats.inputTokens += response.usage?.input_tokens ?? 0;
    stats.outputTokens += response.usage?.output_tokens ?? 0;

    const call = response.content.find((b): b is Anthropic.ToolUseBlock => b.type === "tool_use");
    // hit max_tokens, so the list is incomplete
    if (!call || response.stop_reason === "max_tokens") break;

    const reading = parse(call.input);
    const result = check(reading, ocrSubtotal);
    // keep the best attempt: better check first, then closest
    if (!best || RANK[result.check] < RANK[best.result.check]
        || (RANK[result.check] === RANK[best.result.check] && Math.abs(result.off) < Math.abs(best.result.off))) {
      best = { reading, result };
    }
    if (result.check === "matches-phone" || result.check === "matches-claude" || result.check === "none") break;

    messages.push({ role: "assistant", content: response.content });
    messages.push({
      role: "user",
      content: [{ type: "tool_result", tool_use_id: call.id, content: result.feedback, is_error: true }],
    });
  }

  if (!best) throw new Error("Claude didn't return a receipt.");
  const { reading, result } = best;
  const reconciled = result.check === "matches-phone" || result.check === "matches-claude";
  const orNull = (c: number | null) => (c === null ? null : dollars(c));
  return {
    items: reading.items.map((it) => ({ name: it.name, price: dollars(it.cents) })),
    subtotal: orNull(result.subtotal ?? reading.subtotal),
    tax: orNull(reading.tax),
    total: orNull(reading.total),
    reconciled,
    verified: reconciled,
    check: result.check,
    claudeSubtotal: orNull(reading.subtotal),
    discrepancy: reconciled || result.check === "none" ? null : dollars(result.off),
    attempts,
    timedOut,
    stats,
  };
}
