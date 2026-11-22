// Runs offline: Claude is replaced by a scripted fake, so these test the tools,
// the money math and the agent loop without an API key.
//   npm test
import assert from "node:assert/strict";
import { test } from "node:test";
import type Anthropic from "@anthropic-ai/sdk";
import { allocateCents, computeSplit, fromWire, type WireBill } from "../lib/bill.js";
import { runAgent } from "../lib/agent.js";
import { BillSession, ToolError } from "../lib/tools.js";

const morningGlory = (): WireBill => ({
  items: [
    { id: "A1", name: "N/A Belini", price: "9.00", assignees: [] },
    { id: "A2", name: "Souffle Pancakes", price: "34.00", assignees: [] },
    { id: "A3", name: "Berries & Cream", price: "12.00", assignees: [] },
    { id: "A4", name: "Steak N Egg", price: "26.00", assignees: [] },
    { id: "A5", name: "Surcharge (4.00%)", price: "3.24", assignees: [] },
  ],
  people: [
    { id: "B1", name: "Rachel" },
    { id: "B2", name: "Sam" },
  ],
  tax: "6.53",
  tipPercent: "18",
  usesCustomTip: false,
  customTip: "0",
});

test("pennies always add up to the bill", () => {
  assert.deepEqual(allocateCents([1000 / 3, 1000 / 3, 1000 / 3]), [334, 333, 333]);
  const bill = fromWire(morningGlory());
  bill.items.forEach((it) => (it.assignees = ["B1", "B2"]));
  const split = computeSplit(bill);
  const sum = split.people.reduce((s, p) => s + Number(p.total) * 100, 0);
  assert.equal(Math.round(sum), Math.round(Number(split.billTotal) * 100));
});

test("tip can leave items out, and the server does the math", () => {
  const session = new BillSession(fromWire(morningGlory()));
  session.run("set_tip", { percent: 20, exclude_item_ids: ["i1"] }); // no tip on the drink
  assert.equal(session.bill.usesCustomTip, true);
  assert.equal(session.bill.customTipCents, Math.round((8424 - 900) * 0.2)); // $15.05
});

test("bad ids are rejected without changing anything", () => {
  const session = new BillSession(fromWire(morningGlory()));
  assert.throws(
    () => session.run("set_assignments", { assignments: [{ item_id: "i1", person_ids: ["p1"] }, { item_id: "i9", person_ids: ["p1"] }] }),
    ToolError,
  );
  assert.deepEqual(session.bill.items[0].assignees, []);
});

test("agent loop: add a person, assign items, check the split, reply", async () => {
  // Each entry is one Claude response, in order.
  const script: Partial<Anthropic.Message>[] = [
    toolCall("add_people", { names: ["Priya"] }),
    toolCall("set_assignments", {
      assignments: [
        { item_id: "i1", person_ids: ["p1"] },
        { item_id: "i4", person_ids: ["p1"] },
        { item_id: "i2", person_ids: ["p2", "p3"] },
        { item_id: "i3", person_ids: ["p1", "p2", "p3"] },
        { item_id: "i5", person_ids: ["p1", "p2", "p3"] },
        { item_id: "i99", person_ids: ["p1"] }, // a mistake Claude has to recover from
      ],
    }),
    toolCall("set_assignments", {
      assignments: [
        { item_id: "i1", person_ids: ["p1"] },
        { item_id: "i4", person_ids: ["p1"] },
        { item_id: "i2", person_ids: ["p2", "p3"] },
        { item_id: "i3", person_ids: ["p1", "p2", "p3"] },
        { item_id: "i5", person_ids: ["p1", "p2", "p3"] },
      ],
    }),
    toolCall("get_split", {}),
    { stop_reason: "end_turn", content: [{ type: "text", text: "Rachel $49.80\nSam $25.30\nPriya $25.30", citations: null }] },
  ];

  const seenToolResults: string[] = [];
  const fakeClient = {
    messages: {
      create: async (params: Anthropic.MessageCreateParamsNonStreaming) => {
        const last = params.messages[params.messages.length - 1];
        if (Array.isArray(last.content)) {
          for (const block of last.content) if (block.type === "tool_result") seenToolResults.push(String(block.content));
        }
        const next = script.shift();
        assert.ok(next, "agent called Claude more times than expected");
        return next as Anthropic.Message;
      },
    },
  } as unknown as Pick<Anthropic, "messages">;

  const result = await runAgent(
    { bill: morningGlory(), message: "I had the steak and belini...", userName: "Rachel" },
    fakeClient,
  );

  assert.equal(script.length, 0);
  assert.match(seenToolResults[1], /Unknown item id "i99"/); // error went back to Claude
  assert.equal(result.bill.people.length, 3);
  assert.deepEqual(result.bill.items[1].assignees.length, 2); // pancakes shared by Sam and Priya
  assert.ok(result.actions.includes("Added Priya"));
  assert.match(result.reply, /Rachel/);

  const split = computeSplit(fromWire(result.bill));
  assert.deepEqual(split.unassignedItems, []);
});

let callCount = 0;
function toolCall(name: string, input: object): Partial<Anthropic.Message> {
  return {
    stop_reason: "tool_use",
    content: [{ type: "tool_use", id: `toolu_${++callCount}`, name, input } as Anthropic.ToolUseBlock],
  };
}
