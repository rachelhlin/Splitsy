// claude is mocked, no API key needed
import assert from "node:assert/strict";
import { test } from "node:test";
import type Anthropic from "@anthropic-ai/sdk";
import { rescanReceipt } from "../lib/rescan.js";

function fakeClient(readings: object[]) {
  const sentFeedback: string[] = [];
  let n = 0;
  const client = {
    messages: {
      create: async (params: Anthropic.MessageCreateParamsNonStreaming) => {
        assert.deepEqual(params.tool_choice, { type: "tool", name: "submit_receipt" });
        const last = params.messages[params.messages.length - 1];
        if (Array.isArray(last.content)) {
          for (const block of last.content) if (block.type === "tool_result") sentFeedback.push(String(block.content));
        }
        const input = readings.shift();
        assert.ok(input, "called Claude more times than expected");
        return {
          stop_reason: "tool_use",
          content: [{ type: "tool_use", id: `toolu_${++n}`, name: "submit_receipt", input }],
          usage: { input_tokens: 1500, output_tokens: 200 },
        } as unknown as Anthropic.Message;
      },
    },
  } as unknown as Pick<Anthropic, "messages">;
  return { client, sentFeedback, remaining: readings };
}

const request = { image: "aGVsbG8=", mediaType: "image/jpeg" as const, ocrRows: ["N/A Belini", "9.00"] };

test("a reading that adds up is accepted on the first try", async () => {
  const { client } = fakeClient([
    {
      items: [
        { name: "N/A Belini", price: 9 }, { name: "Souffle Pancakes", price: 34 },
        { name: "Berries & Cream", price: 12 }, { name: "Steak N Egg", price: 26 },
        { name: "Surcharge (4.00%)", price: 3.24 },
      ],
      subtotal: 84.24, tax: 6.53, total: 90.77,
    },
  ]);
  const result = await rescanReceipt(request, client, "test-model");
  assert.equal(result.verified, true);
  assert.equal(result.attempts, 1);
  assert.equal(result.items.length, 5);
  assert.equal(result.subtotal, "84.24");
});

test("a reading that doesn't add up is sent back with the difference, then fixed", async () => {
  const { client, sentFeedback } = fakeClient([
    // misses the surcharge
    { items: [{ name: "Belini", price: 9 }, { name: "Pancakes", price: 34 }, { name: "Berries", price: 12 }, { name: "Steak", price: 26 }], subtotal: 84.24, tax: 6.53, total: 90.77 },
    { items: [{ name: "Belini", price: 9 }, { name: "Pancakes", price: 34 }, { name: "Berries", price: 12 }, { name: "Steak", price: 26 }, { name: "Surcharge", price: 3.24 }], subtotal: 84.24, tax: 6.53, total: 90.77 },
  ]);
  const result = await rescanReceipt(request, client, "test-model");
  assert.equal(result.verified, true);
  assert.equal(result.attempts, 2);
  assert.match(sentFeedback[0], /add up to \$81\.00.*subtotal is \$84\.24.*off by \$3\.24/);
  assert.equal(result.stats.inputTokens, 3000);
});

test("gives up after 3 tries and says it couldn't verify", async () => {
  const wrong = { items: [{ name: "Belini", price: 9 }], subtotal: 84.24, tax: null, total: null };
  const { client, remaining } = fakeClient([wrong, wrong, wrong, wrong]);
  const result = await rescanReceipt(request, client, "test-model");
  assert.equal(result.verified, false);
  assert.equal(result.attempts, 3);
  assert.equal(remaining.length, 1); // never asked for a 4th
});

test("with no printed totals there's nothing to check, so it doesn't retry", async () => {
  const { client } = fakeClient([{ items: [{ name: "Latte", price: 5.25 }], subtotal: null, tax: null, total: null }]);
  const result = await rescanReceipt(request, client, "test-model");
  assert.equal(result.verified, false);
  assert.equal(result.attempts, 1);
});

test("an unverified result reports the remaining difference and keeps the closest reading", async () => {
  const { client } = fakeClient([
    { items: [{ name: "Belini", price: 9 }], subtotal: 84.24, tax: null, total: null }, // off by 75.24
    { items: [{ name: "Belini", price: 9 }, { name: "Pancakes", price: 34 }, { name: "Steak", price: 26 }], subtotal: 84.24, tax: null, total: null }, // off by 15.24
    { items: [{ name: "Belini", price: 9 }, { name: "Pancakes", price: 34 }], subtotal: 84.24, tax: null, total: null }, // off by 41.24
  ]);
  const result = await rescanReceipt(request, client, "test-model");
  assert.equal(result.verified, false);
  assert.equal(result.items.length, 3);
  assert.equal(result.discrepancy, "15.24");
});

test("malformed tool input is dropped instead of crashing", async () => {
  const { client } = fakeClient([
    { items: "Belini 9.00", subtotal: "84.24" },
  ]);
  const result = await rescanReceipt(request, client, "test-model");
  assert.deepEqual(result.items, []);
  assert.equal(result.subtotal, null);

  const { client: messy } = fakeClient([
    { items: [null, { name: 5, price: 3 }, { name: "Tea", price: "4" }, { name: "Cake", price: 6.5 }, { name: "Huge", price: 1e9 }], subtotal: 6.5, tax: null, total: null },
  ]);
  const cleaned = await rescanReceipt(request, messy, "test-model");
  assert.deepEqual(cleaned.items, [{ name: "Cake", price: "6.50" }]);
  assert.equal(cleaned.verified, true);
});

test("a response cut off at max_tokens isn't trusted", async () => {
  const client = {
    messages: {
      create: async () =>
        ({
          stop_reason: "max_tokens",
          content: [{ type: "tool_use", id: "t1", name: "submit_receipt", input: { items: [{ name: "Half", price: 1 }] } }],
          usage: { input_tokens: 1, output_tokens: 1 },
        }) as unknown as Anthropic.Message,
    },
  } as unknown as Pick<Anthropic, "messages">;
  await assert.rejects(rescanReceipt(request, client, "test-model"), /didn't return a receipt/);
});
