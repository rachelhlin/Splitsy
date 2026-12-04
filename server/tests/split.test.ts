import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { toCents } from "../lib/bill.js";
import { type SplitInput, type SplitResult, allocate, computeSplitCents, floorDiv, roundDiv } from "../lib/split.js";

const fixtures: { name: string; input: SplitInput; expected: SplitResult }[] = JSON.parse(
  readFileSync(new URL("../../fixtures/split-cases.json", import.meta.url), "utf8"),
);

test("matches the shared fixtures (the Swift engine is checked against the same file)", () => {
  for (const f of fixtures) assert.deepEqual(computeSplitCents(f.input), f.expected, f.name);
});

test("brunch receipt, checked by hand", () => {
  const r = computeSplitCents(fixtures[0].input);
  // subtotals 40.08 / 22.08 / 22.08; tax 6.53 and tip 16.85 shared by subtotal
  assert.deepEqual(r.people.map((p) => [p.subtotal, p.tax, p.tip, p.total]), [
    [4008, 311, 802, 5121],
    [2208, 171, 442, 2821],
    [2208, 171, 441, 2820],
  ]);
  assert.equal(r.total, 10762);
});

test("integer helpers round the way the Swift version does", () => {
  assert.deepEqual(floorDiv(-7, 3), [-3, 2]);
  assert.equal(roundDiv(5, 2), 3);
  assert.equal(roundDiv(-5, 2), -3);
  assert.equal(roundDiv(1684_8, 10), 1685);
  assert.deepEqual(allocate(10, [1, 1, 1], 3), [4, 3, 3]); // ties go to the first bucket
  assert.deepEqual(allocate(5, [0, 0], 0), [0, 5]); // nothing to share by: last bucket
});

test("money strings convert exactly", () => {
  assert.equal(toCents("12.5"), 1250);
  assert.equal(toCents("-3.00"), -300);
  assert.equal(toCents("0.07"), 7);
  assert.equal(toCents(1.005), 101);
  assert.equal(toCents(-1.005), -101);
  assert.throws(() => toCents("12.345"));
  assert.throws(() => toCents("1e3"));
  assert.throws(() => toCents("$5"));
});

// seeded
function rng(seed: number) {
  return () => {
    seed = (seed * 1103515245 + 12345) % 2 ** 31;
    return seed / 2 ** 31;
  };
}

test("invariants hold on 3,000 random bills", () => {
  const rand = rng(42);
  const int = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1));
  for (let n = 0; n < 3000; n++) {
    const peopleCount = int(0, 6);
    const items = Array.from({ length: int(0, 12) }, () => ({
      cents: rand() < 0.1 ? -int(1, 1500) : int(0, 10_000),
      people: Array.from({ length: int(0, peopleCount) }, () => int(0, Math.max(0, peopleCount - 1))).filter(() => peopleCount > 0),
      excludedFromTip: rand() < 0.2,
    }));
    const input: SplitInput = {
      items,
      peopleCount,
      taxCents: int(0, 5000),
      tipBasisPoints: int(0, 3000),
      customTipCents: rand() < 0.2 ? int(0, 5000) : null,
    };
    const r = computeSplitCents(input);
    const label = JSON.stringify(input);

    for (const p of r.people) {
      assert.equal(p.subtotal + p.tax + p.tip, p.total, `person lines add up: ${label}`);
      assert.equal(p.items.reduce((s, [, c]) => s + c, 0), p.subtotal, `item lines add up: ${label}`);
    }
    const sum = (f: (p: SplitResult["people"][number]) => number) => r.people.reduce((s, p) => s + f(p), 0);
    assert.equal(sum((p) => p.total) + r.unassigned.total, r.total, `totals add up to the bill: ${label}`);
    assert.equal(sum((p) => p.tax) + r.unassigned.tax, input.taxCents, `tax adds up: ${label}`);
    assert.equal(sum((p) => p.tip) + r.unassigned.tip, r.tip, `tip adds up: ${label}`);

    // someone whose items are all left out of the tip pays none of it (when anything is tippable)
    if (r.tippableSubtotal > 0) {
      r.people.forEach((p, i) => {
        const tippable = input.items.some((it, k) => !it.excludedFromTip && it.people.includes(i) && p.items.some(([idx]) => idx === k));
        if (!tippable) assert.equal(p.tip, 0, `no tip on excluded-only person: ${label}`);
      });
    }
  }
});
