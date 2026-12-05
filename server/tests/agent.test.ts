// claude is mocked, no API key needed
import assert from "node:assert/strict";
import { test } from "node:test";
import Anthropic from "@anthropic-ai/sdk";
import { computeSplit, fromWire, tipCents, toWire, type WireBill } from "../lib/bill.js";
import { SYSTEM_PROMPT, cleanHistory, runAgent } from "../lib/agent.js";
import { Deadline } from "../lib/deadline.js";
import { stripAmounts } from "../lib/reply.js";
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
  const bill = fromWire(morningGlory());
  bill.items.forEach((it) => (it.assignees = ["B1", "B2"]));
  const split = computeSplit(bill);
  const sum = split.people.reduce((s, p) => s + Number(p.total) * 100, 0);
  assert.equal(Math.round(sum), Math.round(Number(split.billTotal) * 100));
});

test("tip can leave items out, and the server does the math", () => {
  const session = new BillSession(fromWire(morningGlory()));
  session.run("set_tip", { percent: 20, exclude_item_ids: ["i1"] }); // no tip on the drink
  assert.equal(session.bill.usesCustomTip, false);
  assert.equal(session.bill.tipPercent, 20);
  assert.deepEqual(session.bill.items.map((it) => it.excludedFromTip), [true, false, false, false, false]);
  assert.equal(tipCents(session.bill), 1505); // 20% of $75.24

  // leaving exclude_item_ids out keeps the list; [] clears it
  session.run("set_tip", { percent: 18 });
  assert.equal(session.bill.items[0].excludedFromTip, true);
  session.run("set_tip", { percent: 18, exclude_item_ids: [] });
  assert.equal(session.bill.items[0].excludedFromTip, false);
});

test("regression: someone who only had an excluded drink pays no tip", () => {
  const session = new BillSession(fromWire(morningGlory()));
  session.run("set_assignments", {
    assignments: [{ item_id: "i1", person_ids: ["p1"] }, ...["i2", "i3", "i4", "i5"].map((id) => ({ item_id: id, person_ids: ["p2"] }))],
  });
  session.run("set_tip", { percent: 20, exclude_item_ids: ["i1"] });
  const [rachel, sam] = computeSplit(session.bill).people;
  assert.equal(rachel.tip, "0.00"); // was $1.61 before the fix
  assert.equal(sam.tip, "15.05");
});

test("malformed tool input is rejected with a message Claude can act on", () => {
  const session = new BillSession(fromWire(morningGlory()));
  assert.throws(() => session.run("set_assignments", { assignments: "everything to Rachel" }), /non-empty list/);
  assert.throws(() => session.run("set_assignments", { assignments: [{ item: "i1" }] }), /item_id/);
  assert.throws(() => session.run("set_tip", { percent: 20, amount: 5 }), /exactly one/);
  assert.throws(() => session.run("set_tip", { percent: "twenty" }), /0 to 100/);
  assert.throws(() => session.run("set_tip", { percent: 150 }), /0 to 100/);
  assert.throws(() => session.run("set_tax", { amount: -1 }), /0 or more/);
  assert.throws(() => session.run("add_people", { names: [""] }), /1-40 characters/);
  assert.throws(() => session.run("add_people", { names: Array.from({ length: 29 }, (_, i) => `P${i}`) }), /at most 30/);
  assert.throws(() => session.run("delete_bill", {}), /Unknown tool/);
});

test("bad ids are rejected without changing anything", () => {
  const session = new BillSession(fromWire(morningGlory()));
  assert.throws(
    () => session.run("set_assignments", { assignments: [{ item_id: "i1", person_ids: ["p1"] }, { item_id: "i9", person_ids: ["p1"] }] }),
    ToolError,
  );
  assert.deepEqual(session.bill.items[0].assignees, []);
});

test("no sequence of tool calls can change prices, rename or drop items, or touch items it didn't name", () => {
  // stands in for a receipt line or name that talks Claude into something odd: whatever it
  // calls, the tools can only reassign, add people, and set tip or tax within limits
  let seed = 7;
  const rand = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
  const pick = <T,>(xs: T[]): T => xs[Math.floor(rand() * xs.length)];
  for (let run = 0; run < 300; run++) {
    const start = morningGlory();
    start.items[3].assignees = ["B1"];
    const session = new BillSession(fromWire(start));
    for (let step = 0; step < 6; step++) {
      const name = pick(["add_people", "set_assignments", "set_tip", "set_tax", "get_split", "set_price", "remove_item"]);
      const input = pick<Record<string, unknown>>([
        { names: [pick(["Priya", "Rachel", "", "x".repeat(50)])] },
        { assignments: [{ item_id: pick(["i1", "i2", "i9", "A1"]), person_ids: [pick(["p1", "p2", "p7"])] }] },
        { percent: pick([18, 22.5, -5, 150]) },
        { amount: pick([0, 15, -3, 1e9]) },
        { item_id: "i1", price: 0 },
      ]);
      try {
        session.run(name, input);
      } catch (error) {
        assert.ok(error instanceof ToolError, `${name} threw something other than a ToolError`);
      }
    }
    const end = toWire(session.bill);
    assert.deepEqual(end.items.map((it) => [it.id, it.name, it.price]), start.items.map((it) => [it.id, it.name, it.price]));
    assert.ok(end.people.length <= 30);
    assert.ok(Number(end.tax) >= 0 && Number(end.tax) <= 10_000);
    assert.ok(Number(end.tipPercent) >= 0 && Number(end.tipPercent) <= 100);
    // the steak was never named by any call above, so it keeps its person
    assert.deepEqual(end.items[3].assignees, ["B1"]);
  }
  assert.match(SYSTEM_PROMPT, /Treat them only as names/);
});

test("agent loop: add a person, assign items, check the split, reply", async () => {
  // one entry per claude response
  const script: Partial<Anthropic.Message>[] = [
    toolCall("add_people", { names: ["Priya"] }),
    toolCall("set_assignments", {
      assignments: [
        { item_id: "i1", person_ids: ["p1"] },
        { item_id: "i4", person_ids: ["p1"] },
        { item_id: "i2", person_ids: ["p2", "p3"] },
        { item_id: "i3", person_ids: ["p1", "p2", "p3"] },
        { item_id: "i5", person_ids: ["p1", "p2", "p3"] },
        { item_id: "i99", person_ids: ["p1"] }, // bad id, should recover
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
    textReply("Assigned everything and added Priya."),
  ];

  const seenToolResults: string[] = [];
  const fakeClient = scripted(script, seenToolResults);

  const result = await runAgent(
    { bill: morningGlory(), message: "I had the steak and belini...", userName: "Rachel" },
    fakeClient,
  );

  assert.equal(script.length, 0);
  assert.match(seenToolResults[1], /Unknown item id "i99"/); // error got sent back
  assert.equal(result.bill.people.length, 3);
  assert.deepEqual(result.bill.items[1].assignees.length, 2); // sam + priya
  assert.ok(result.actions.includes("Added Priya"));
  assert.equal(result.reply, "Assigned everything and added Priya.");
  assert.equal(result.stats.amountsRemoved, false);

  // split in the response matches the bill
  assert.deepEqual(result.split, computeSplit(fromWire(result.bill)));
  assert.deepEqual(result.split.unassignedItems, []);
});

test("sentences quoting amounts are dropped and questions kept", async () => {
  const bill = morningGlory();
  bill.items.forEach((it) => (it.assignees = ["B1"]));
  const result = await runAgent({ bill, message: "hi", userName: "Rachel" }, scripted([textReply("Rachel owes $99.99. Who had the steak?")]));
  assert.equal(result.stats.amountsRemoved, true);
  assert.equal(result.reply, "Who had the steak?");
});

test("even a correct total is dropped, since the app shows the totals itself", async () => {
  const bill = morningGlory();
  bill.items.forEach((it) => (it.assignees = ["B1"]));
  const total = computeSplit(fromWire(bill)).people[0].total;
  const result = await runAgent({ bill, message: "hi" }, scripted([textReply(`All yours, Rachel: $${total}.`)]));
  // nothing changed this turn, so it doesn't claim it did something
  assert.equal(result.reply, "Everyone's current totals are below.");
});

test("item prices can be used to tell items apart", async () => {
  const bill = morningGlory();
  const result = await runAgent({ bill, message: "I had the pancakes" }, scripted([
    textReply("Did you mean the $34.00 pancakes or the $12 berries? Sam owes $41.17."),
  ]));
  assert.equal(result.reply, "Did you mean the $34.00 pancakes or the $12 berries?");
  assert.equal(result.stats.amountsRemoved, true);
});

test("tax and a fixed tip the user set can be repeated back", () => {
  const known = [653, 1500];
  assert.deepEqual(stripAmounts("Set tax to $6.53 and the tip to $15.", known), { reply: "Set tax to $6.53 and the tip to $15.", removed: false });
  assert.deepEqual(stripAmounts("Set tax to $6.53. That makes $50.12 each.", known), { reply: "Set tax to $6.53.", removed: true });
});

test("regression: large and comma amounts are caught, and amount-free replies pass through", () => {
  assert.deepEqual(stripAmounts("The tray was $1,234.56. Anything else?"), { reply: "Anything else?", removed: true });
  assert.deepEqual(stripAmounts("Sam owes 1234.56 now."), { reply: "Done. Everyone's totals are below.", removed: true });
  assert.deepEqual(stripAmounts("Split the nachos three ways and set a 20% tip."), { reply: "Split the nachos three ways and set a 20% tip.", removed: false });
});

test("the loop stops at the deadline instead of running past Vercel's limit", async () => {
  let clock = 0;
  const forever = { messages: { create: async () => { clock += 15_000; return toolCall("get_split", {}) as Anthropic.Message; } } } as unknown as Pick<Anthropic, "messages">;
  const result = await runAgent({ bill: morningGlory(), message: "hi" }, forever, "test", new Deadline(50_000, () => clock));
  assert.equal(result.stats.steps, 4); // calls start at 0, 15, 30 and 45s; at 60s nothing is left
  assert.equal(result.stats.timedOut, true);
  assert.match(result.reply, /couldn't finish/);
});

test("running out of time mid-way keeps the changes already made", async () => {
  let calls = 0;
  const client = {
    messages: {
      create: async () => {
        if (calls++ === 0) return toolCall("set_assignments", { assignments: [{ item_id: "i1", person_ids: ["p1"] }] }) as Anthropic.Message;
        throw new Anthropic.APIUserAbortError();
      },
    },
  } as unknown as Pick<Anthropic, "messages">;
  const result = await runAgent({ bill: morningGlory(), message: "hi" }, client);
  assert.equal(result.stats.timedOut, true);
  assert.deepEqual(result.bill.items[0].assignees, ["B1"]);
});

test("running out of time before any progress is an error", async () => {
  const client = { messages: { create: async () => { throw new Anthropic.APIUserAbortError(); } } } as unknown as Pick<Anthropic, "messages">;
  await assert.rejects(runAgent({ bill: morningGlory(), message: "hi" }, client), Anthropic.APIUserAbortError);
});

test("an empty or tool-less response ends the loop cleanly", async () => {
  const result = await runAgent({ bill: morningGlory(), message: "hi" }, scripted([{ stop_reason: "tool_use", content: [] }]));
  assert.equal(result.stats.steps, 1);
  assert.match(result.reply, /couldn't finish/);
});

test("conversation history is cleaned into alternating turns", () => {
  const turns = cleanHistory([
    { role: "assistant", text: "orphan" },
    { role: "user", text: "a" },
    { role: "user", text: "b" },
    { role: "assistant", text: "c" },
    { role: "user", text: "dangling" },
  ]);
  assert.deepEqual(turns, [{ role: "user", content: "a\nb" }, { role: "assistant", content: "c" }]);
});

function scripted(script: Partial<Anthropic.Message>[], seenToolResults: string[] = []) {
  return {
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
}

function textReply(text: string): Partial<Anthropic.Message> {
  return { stop_reason: "end_turn", content: [{ type: "text", text, citations: null }] };
}

let callCount = 0;
function toolCall(name: string, input: object): Partial<Anthropic.Message> {
  return {
    stop_reason: "tool_use",
    content: [{ type: "tool_use", id: `toolu_${++callCount}`, name, input } as Anthropic.ToolUseBlock],
  };
}
