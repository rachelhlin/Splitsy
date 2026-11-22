// Runs every eval case through the real agent and scores the results.
//
//   npm run eval                                  # all cases, default model
//   npm run eval -- --model claude-sonnet-5-5     # compare another model
//   npm run eval -- --runs 3                      # run each case 3 times (checks consistency)
//   npm run eval -- --only bar-ambiguous          # one case
//   npm run eval -- --check                       # check the cases themselves, no API calls
import { mkdirSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { type AgentResponse, DEFAULT_MODEL, runAgent } from "../lib/agent.js";
import { type WireBill, computeSplit, fromWire, subtotalCents, tipCents, toCents } from "../lib/bill.js";
import { type EvalCase, cases } from "./cases.js";

const { values: args } = parseArgs({
  options: {
    model: { type: "string", default: process.env.AGENT_MODEL || DEFAULT_MODEL },
    runs: { type: "string", default: "1" },
    only: { type: "string" },
    check: { type: "boolean", default: false },
    concurrency: { type: "string", default: "4" },
  },
});

interface Score {
  pass: boolean;
  itemsCorrect: number;
  itemsTotal: number;
  replyNumbersOk: boolean;
  problems: string[];
}

// ---------- Scoring ----------

const key = (names: string[]) => names.map((n) => n.trim().toLowerCase()).sort().join(" + ") || "(nobody)";

function score(c: EvalCase, bill: WireBill, reply: string): Score {
  const problems: string[] = [];
  const nameOf = (id: string) => bill.people.find((p) => p.id === id)?.name ?? `?${id}`;
  const itemName = (id: string) => c.bill.items.find((it) => it.id === id)?.name ?? id;
  const actual = (id: string) => key((bill.items.find((it) => it.id === id)?.assignees ?? []).map(nameOf));
  const expected = (id: string) => key(c.expect.items[id] ?? []);

  // Items
  let itemsCorrect = 0;
  const grouped = new Set((c.expect.sameItems ?? []).flat());
  for (const group of c.expect.sameItems ?? []) {
    const got = group.map(actual).sort();
    const want = group.map(expected).sort();
    if (got.join("|") === want.join("|")) itemsCorrect += group.length;
    else problems.push(`${itemName(group[0])} ×${group.length}: got [${got.join("], [")}], expected [${want.join("], [")}]`);
  }
  for (const item of c.bill.items) {
    if (grouped.has(item.id)) continue;
    if (actual(item.id) === expected(item.id)) itemsCorrect++;
    else problems.push(`${item.name}: got ${actual(item.id)}, expected ${expected(item.id)}`);
  }

  // People
  if (c.expect.people && key(bill.people.map((p) => p.name)) !== key(c.expect.people)) {
    problems.push(`people: got ${key(bill.people.map((p) => p.name))}, expected ${key(c.expect.people)}`);
  }

  // Tip and tax (compared in cents, however the agent chose to set them)
  const start = fromWire(c.bill);
  const end = fromWire(bill);
  let wantTip = tipCents(start);
  if (c.expect.tip && "amount" in c.expect.tip) wantTip = toCents(c.expect.tip.amount);
  if (c.expect.tip && "percent" in c.expect.tip) {
    const excluded = (c.expect.tip.exclude ?? []).reduce(
      (sum, id) => sum + toCents(c.bill.items.find((it) => it.id === id)!.price), 0);
    wantTip = Math.round(((subtotalCents(start) - excluded) * c.expect.tip.percent) / 100);
  }
  if (tipCents(end) !== wantTip) problems.push(`tip: got $${(tipCents(end) / 100).toFixed(2)}, expected $${(wantTip / 100).toFixed(2)}`);

  const wantTax = c.expect.tax !== undefined ? toCents(c.expect.tax) : start.taxCents;
  if (end.taxCents !== wantTax) problems.push(`tax: got $${(end.taxCents / 100).toFixed(2)}, expected $${(wantTax / 100).toFixed(2)}`);

  // Asking
  if (c.expect.asks && !reply.includes("?")) problems.push("should have asked a question");

  // Any total quoted in the reply ("Rachel $41.12") must match the real split.
  let replyNumbersOk = true;
  for (const person of computeSplit(end).people) {
    const escaped = person.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const match = reply.match(new RegExp(`${escaped}\\W{0,4}\\$(\\d+\\.\\d{2})`, "i"));
    if (match && match[1] !== person.total) {
      replyNumbersOk = false;
      problems.push(`reply says ${person.name} owes $${match[1]}, real total is $${person.total}`);
    }
  }

  return { pass: problems.length === 0, itemsCorrect, itemsTotal: c.bill.items.length, replyNumbersOk, problems };
}

// ---------- Check mode: make sure every case is well-formed ----------

function checkCases(list: EvalCase[]) {
  let ok = true;
  const ids = new Set<string>();
  for (const c of list) {
    const fail = (msg: string) => { ok = false; console.log(`✗ ${c.id}: ${msg}`); };
    if (ids.has(c.id)) fail("duplicate id");
    ids.add(c.id);
    const itemIds = c.bill.items.map((it) => it.id);
    for (const id of itemIds) if (!(id in c.expect.items)) fail(`expect.items is missing ${id}`);
    for (const id of Object.keys(c.expect.items)) if (!itemIds.includes(id)) fail(`expect.items has unknown ${id}`);
    for (const id of (c.expect.sameItems ?? []).flat()) if (!itemIds.includes(id)) fail(`sameItems has unknown ${id}`);

    // Build the perfect answer and make sure it scores 100%.
    const names = new Set([...c.bill.people.map((p) => p.name), ...(c.expect.people ?? []), ...Object.values(c.expect.items).flat()]);
    const people = [...names].map((name) => ({ id: `P-${name}`, name }));
    const perfect: WireBill = {
      ...c.bill,
      people,
      items: c.bill.items.map((it) => ({ ...it, assignees: c.expect.items[it.id].map((n) => `P-${n}`) })),
      tax: c.expect.tax !== undefined ? c.expect.tax.toFixed(2) : c.bill.tax,
    };
    const tip = c.expect.tip;
    if (tip && "amount" in tip) Object.assign(perfect, { usesCustomTip: true, customTip: tip.amount.toFixed(2) });
    if (tip && "percent" in tip) {
      const start = fromWire(c.bill);
      const excluded = (tip.exclude ?? []).reduce((s, id) => s + toCents(c.bill.items.find((it) => it.id === id)!.price), 0);
      const cents = Math.round(((subtotalCents(start) - excluded) * tip.percent) / 100);
      Object.assign(perfect, { usesCustomTip: true, customTip: (cents / 100).toFixed(2) });
    }
    const s = score(c, perfect, c.expect.asks ? "Who had it?" : "");
    if (!s.pass) fail(`perfect answer doesn't pass: ${s.problems.join("; ")}`);
  }
  console.log(ok ? `✓ All ${list.length} cases are well-formed.` : "\nFix the cases above.");
  process.exit(ok ? 0 : 1);
}

// ---------- Run ----------

async function main() {
  const selected = args.only ? cases.filter((c) => c.id === args.only) : cases;
  if (selected.length === 0) throw new Error(`No case named "${args.only}"`);
  if (args.check) return checkCases(selected);

  const runs = Number(args.runs);
  const jobs = selected.flatMap((c) => Array.from({ length: runs }, (_, run) => ({ c, run })));
  console.log(`Running ${selected.length} cases × ${runs} run(s) on ${args.model}\n`);

  const results: { id: string; run: number; score: Score; reply: string; seconds: number; stats?: AgentResponse["stats"]; error?: string }[] = [];
  let next = 0;
  async function worker() {
    while (next < jobs.length) {
      const { c, run } = jobs[next++];
      const started = Date.now();
      try {
        const res = await runAgent({ bill: c.bill, message: c.message, userName: c.userName, history: c.history }, undefined, args.model);
        const s = score(c, res.bill, res.reply);
        const seconds = (Date.now() - started) / 1000;
        results.push({ id: c.id, run, score: s, reply: res.reply, seconds, stats: res.stats });
        console.log(`${s.pass ? "✓" : "✗"} ${c.id}${runs > 1 ? ` (run ${run + 1})` : ""}  ${seconds.toFixed(1)}s`);
        for (const p of s.problems) console.log(`    ${p}`);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        results.push({ id: c.id, run, score: { pass: false, itemsCorrect: 0, itemsTotal: c.bill.items.length, replyNumbersOk: false, problems: [message] }, reply: "", seconds: 0, error: message });
        console.log(`✗ ${c.id}  ERROR: ${message}`);
      }
    }
  }
  await Promise.all(Array.from({ length: Number(args.concurrency) }, worker));

  // Summary
  const n = results.length;
  const ok = results.filter((r) => !r.error);
  const pct = (x: number, total: number) => `${((100 * x) / Math.max(total, 1)).toFixed(0)}%`;
  const passed = results.filter((r) => r.score.pass).length;
  const items = results.reduce((s, r) => s + r.score.itemsCorrect, 0);
  const itemsTotal = results.reduce((s, r) => s + r.score.itemsTotal, 0);
  const replyOk = results.filter((r) => r.score.replyNumbersOk).length;
  const avg = (f: (r: (typeof ok)[number]) => number) => ok.reduce((s, r) => s + f(r), 0) / Math.max(ok.length, 1);

  const summary = {
    model: args.model,
    cases: selected.length,
    runs,
    passRate: pct(passed, n),
    itemAccuracy: pct(items, itemsTotal),
    replyNumbersCorrect: pct(replyOk, n),
    avgSeconds: avg((r) => r.seconds).toFixed(1),
    avgSteps: avg((r) => r.stats?.steps ?? 0).toFixed(1),
    avgInputTokens: Math.round(avg((r) => r.stats?.inputTokens ?? 0)),
    avgOutputTokens: Math.round(avg((r) => r.stats?.outputTokens ?? 0)),
    errors: n - ok.length,
  };

  console.log(`
──────── ${summary.model} ────────
Cases passed:          ${passed}/${n} (${summary.passRate})
Items assigned right:  ${items}/${itemsTotal} (${summary.itemAccuracy})
Totals in reply right: ${summary.replyNumbersCorrect}
Avg time per split:    ${summary.avgSeconds}s  (${summary.avgSteps} Claude calls)
Avg tokens per split:  ${summary.avgInputTokens} in / ${summary.avgOutputTokens} out
${summary.errors ? `Errors:                ${summary.errors}\n` : ""}`);
  console.log("Cost per split = tokens × the model's price per token (see Anthropic's pricing page).");

  mkdirSync(new URL("./results/", import.meta.url), { recursive: true });
  const file = new URL(`./results/${args.model}-${new Date().toISOString().slice(0, 16).replace(":", "")}.json`, import.meta.url);
  writeFileSync(file, JSON.stringify({ summary, results }, null, 2));
  console.log(`Saved details to evals/results/${file.pathname.split("/").pop()}`);
}

await main();
