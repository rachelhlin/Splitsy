// runs the eval cases against the real model
//   npm run eval                                  # all cases, default model
//   npm run eval -- --model claude-sonnet-5-5     # compare another model
//   npm run eval -- --runs 3                      # run each case 3 times
//   npm run eval -- --only bar-ambiguous          # one case
//   npm run eval -- --check                       # just validate the cases
//   npm run eval -- --input-price 1 --output-price 5   # $ per million tokens, for a cost estimate
import { execSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { type AgentResponse, DEFAULT_MODEL, runAgent } from "../lib/agent.js";
import { type Bill, type WireBill, fromWire, tipCents, toCents } from "../lib/bill.js";
import { stripAmounts } from "../lib/reply.js";
import { type EvalCase, cases } from "./cases.js";

const { values: args } = parseArgs({
  options: {
    model: { type: "string", default: process.env.AGENT_MODEL || DEFAULT_MODEL },
    runs: { type: "string", default: "1" },
    only: { type: "string" },
    check: { type: "boolean", default: false },
    concurrency: { type: "string", default: "4" },
    "input-price": { type: "string" },
    "output-price": { type: "string" },
  },
});

interface Score {
  pass: boolean;
  itemsCorrect: number;
  itemsTotal: number;
  problems: string[];
}


// starting bill with the expected tip settings
function expectedTipBill(c: EvalCase): Bill {
  const bill = fromWire(c.bill);
  const tip = c.expect.tip;
  if (tip && "amount" in tip) {
    bill.usesCustomTip = true;
    bill.customTipCents = toCents(tip.amount);
  }
  if (tip && "percent" in tip) {
    bill.usesCustomTip = false;
    bill.tipPercent = tip.percent;
    const excluded = new Set(tip.exclude ?? []);
    for (const it of bill.items) it.excludedFromTip = excluded.has(it.id);
  }
  return bill;
}

const key = (names: string[]) => names.map((n) => n.trim().toLowerCase()).sort().join(" + ") || "(nobody)";

function score(c: EvalCase, bill: WireBill, reply: string): Score {
  const problems: string[] = [];
  const nameOf = (id: string) => bill.people.find((p) => p.id === id)?.name ?? `?${id}`;
  const itemName = (id: string) => c.bill.items.find((it) => it.id === id)?.name ?? id;
  const actual = (id: string) => key((bill.items.find((it) => it.id === id)?.assignees ?? []).map(nameOf));
  const expected = (id: string) => key(c.expect.items[id] ?? []);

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

  if (c.expect.people && key(bill.people.map((p) => p.name)) !== key(c.expect.people)) {
    problems.push(`people: got ${key(bill.people.map((p) => p.name))}, expected ${key(c.expect.people)}`);
  }

  // compare tip in cents, and which items are excluded
  const start = fromWire(c.bill);
  const end = fromWire(bill);
  const want = expectedTipBill(c);
  const wantTip = tipCents(want);
  if (tipCents(end) !== wantTip) problems.push(`tip: got $${(tipCents(end) / 100).toFixed(2)}, expected $${(wantTip / 100).toFixed(2)}`);
  const skipped = (b: Bill) => b.items.filter((it) => it.excludedFromTip).map((it) => it.name).sort().join(", ") || "(none)";
  if (skipped(end) !== skipped(want)) problems.push(`left out of tip: got ${skipped(end)}, expected ${skipped(want)}`);

  const wantTax = c.expect.tax !== undefined ? toCents(c.expect.tax) : start.taxCents;
  if (end.taxCents !== wantTax) problems.push(`tax: got $${(end.taxCents / 100).toFixed(2)}, expected $${(wantTax / 100).toFixed(2)}`);

  if (c.expect.asks && !reply.includes("?")) problems.push("should have asked a question");

  // the server already removed any amount that isn't on the bill; this checks that held
  const known = [...end.items.map((it) => it.priceCents), end.taxCents, ...(end.customTipCents ? [end.customTipCents] : [])];
  if (stripAmounts(reply, known).removed) problems.push("reply contains an amount that isn't on the bill");

  return { pass: problems.length === 0, itemsCorrect, itemsTotal: c.bill.items.length, problems };
}

// --check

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

    // a perfect answer should score 100%
    const names = new Set([...c.bill.people.map((p) => p.name), ...(c.expect.people ?? []), ...Object.values(c.expect.items).flat()]);
    const people = [...names].map((name) => ({ id: `P-${name}`, name }));
    const perfect: WireBill = {
      ...c.bill,
      people,
      items: c.bill.items.map((it) => ({ ...it, assignees: c.expect.items[it.id].map((n) => `P-${n}`) })),
      tax: c.expect.tax !== undefined ? c.expect.tax.toFixed(2) : c.bill.tax,
    };
    const tipped = expectedTipBill(c);
    Object.assign(perfect, {
      usesCustomTip: tipped.usesCustomTip,
      customTip: (tipped.customTipCents / 100).toFixed(2),
      tipPercent: String(tipped.tipPercent),
    });
    perfect.items = perfect.items.map((it, i) => ({ ...it, excludedFromTip: tipped.items[i].excludedFromTip }));
    const s = score(c, perfect, c.expect.asks ? "Who had it?" : "");
    if (!s.pass) fail(`perfect answer doesn't pass: ${s.problems.join("; ")}`);
  }
  console.log(ok ? `✓ All ${list.length} cases are well-formed.` : "\nFix the cases above.");
  process.exit(ok ? 0 : 1);
}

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
        results.push({ id: c.id, run, score: { pass: false, itemsCorrect: 0, itemsTotal: c.bill.items.length, problems: [message] }, reply: "", seconds: 0, error: message });
        console.log(`✗ ${c.id}  ERROR: ${message}`);
      }
    }
  }
  await Promise.all(Array.from({ length: Number(args.concurrency) }, worker));

  const n = results.length;
  const ok = results.filter((r) => !r.error);
  const pct = (x: number, total: number) => `${((100 * x) / Math.max(total, 1)).toFixed(0)}%`;
  const passed = results.filter((r) => r.score.pass).length;
  const items = results.reduce((s, r) => s + r.score.itemsCorrect, 0);
  const itemsTotal = results.reduce((s, r) => s + r.score.itemsTotal, 0);
  const avg = (f: (r: (typeof ok)[number]) => number) => ok.reduce((s, r) => s + f(r), 0) / Math.max(ok.length, 1);

  const summary = {
    model: args.model,
    cases: selected.length,
    runs,
    passRate: pct(passed, n),
    itemAccuracy: pct(items, itemsTotal),
    repliesWithAmountsRemoved: ok.filter((r) => r.stats?.amountsRemoved).length,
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
Replies that quoted amounts: ${summary.repliesWithAmountsRemoved} (removed before reaching the app)
Avg time per split:    ${summary.avgSeconds}s  (${summary.avgSteps} Claude calls)
Avg tokens per split:  ${summary.avgInputTokens} in / ${summary.avgOutputTokens} out
${summary.errors ? `Errors:                ${summary.errors}\n` : ""}`);
  const inPrice = Number(args["input-price"]), outPrice = Number(args["output-price"]);
  const costPerSplit = inPrice > 0 && outPrice > 0
    ? (summary.avgInputTokens * inPrice + summary.avgOutputTokens * outPrice) / 1_000_000
    : null;
  console.log(costPerSplit === null
    ? "Pass --input-price and --output-price (dollars per million tokens, from Anthropic's pricing page) to estimate cost."
    : `Estimated cost per split: $${costPerSplit.toFixed(4)}`);

  mkdirSync(new URL("./results/", import.meta.url), { recursive: true });
  const file = new URL(`./results/${args.model}-${new Date().toISOString().slice(0, 16).replace(":", "")}.json`, import.meta.url);
  writeFileSync(file, JSON.stringify({ summary, results }, null, 2));
  console.log(`Saved details to evals/results/${file.pathname.split("/").pop()}`);

  // small summary meant to be committed, so the README numbers can be traced to a run.
  // case ids and pass/fail only, no replies.
  if (!args.only) {
    let commit = "unknown";
    try {
      commit = execSync("git rev-parse --short HEAD", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
    } catch {}
    const record = {
      date: new Date().toISOString().slice(0, 10),
      commit,
      ...summary,
      passed: `${passed}/${n}`,
      itemsRight: `${items}/${itemsTotal}`,
      estimatedCostPerSplit: costPerSplit === null ? null : Number(costPerSplit.toFixed(5)),
      perCase: selected.map((c) => ({
        id: c.id,
        passed: results.filter((r) => r.id === c.id && r.score.pass).length,
        runs,
      })),
    };
    const out = new URL(`./summaries/${args.model}.json`, import.meta.url);
    mkdirSync(new URL("./summaries/", import.meta.url), { recursive: true });
    writeFileSync(out, JSON.stringify(record, null, 2) + "\n");
    console.log(`Summary for the repo: evals/summaries/${args.model}.json`);
  }
}

await main();
