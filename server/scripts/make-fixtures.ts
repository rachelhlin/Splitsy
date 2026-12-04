// npm run fixtures. Only rerun when changing the math on purpose, then check the diff.
import { writeFileSync } from "node:fs";
import { type SplitInput, computeSplitCents } from "../lib/split.js";

const item = (cents: number, people: number[], excludedFromTip = false) => ({ cents, people, excludedFromTip });

const cases: { name: string; input: SplitInput }[] = [
  {
    name: "brunch: shared items, a fee, 20% tip",
    input: {
      items: [item(900, [0]), item(3400, [1, 2]), item(1200, [0, 1, 2]), item(2600, [0]), item(324, [0, 1, 2])],
      peopleCount: 3, taxCents: 653, tipBasisPoints: 2000, customTipCents: null,
    },
  },
  {
    name: "three-way split with leftover cents everywhere",
    input: { items: [item(1000, [0, 1, 2]), item(701, [0, 1, 2])], peopleCount: 3, taxCents: 149, tipBasisPoints: 1800, customTipCents: null },
  },
  {
    name: "no tip on the drink: drink-only person pays no tip",
    input: { items: [item(900, [0], true), item(7524, [1])], peopleCount: 2, taxCents: 0, tipBasisPoints: 2000, customTipCents: null },
  },
  {
    name: "fixed tip shared only by tippable items",
    input: { items: [item(1600, [0], true), item(1600, [1], true), item(4200, [0, 1, 2])], peopleCount: 3, taxCents: 512, tipBasisPoints: 1800, customTipCents: 1500 },
  },
  {
    name: "discount line shared by everyone",
    input: { items: [item(2000, [0]), item(1500, [1]), item(-500, [0, 1])], peopleCount: 2, taxCents: 270, tipBasisPoints: 1800, customTipCents: null },
  },
  {
    name: "unassigned item keeps its own tax and tip",
    input: { items: [item(1200, [0]), item(800, []), item(1000, [1])], peopleCount: 2, taxCents: 300, tipBasisPoints: 2000, customTipCents: null },
  },
  {
    name: "fractional tip percent",
    input: { items: [item(3333, [0, 1])], peopleCount: 2, taxCents: 0, tipBasisPoints: 1750, customTipCents: null },
  },
  {
    name: "leftover cents rotate across items",
    input: { items: [item(100, [0, 1, 2]), item(100, [0, 1, 2]), item(100, [0, 1, 2])], peopleCount: 3, taxCents: 0, tipBasisPoints: 0, customTipCents: null },
  },
  {
    name: "person with nothing assigned",
    input: { items: [item(2500, [0])], peopleCount: 2, taxCents: 200, tipBasisPoints: 1500, customTipCents: null },
  },
  {
    name: "everything left out of the tip but a fixed tip was given",
    input: { items: [item(1000, [0], true), item(1000, [1], true)], peopleCount: 2, taxCents: 100, tipBasisPoints: 1800, customTipCents: 400 },
  },
  {
    name: "empty bill",
    input: { items: [], peopleCount: 2, taxCents: 0, tipBasisPoints: 1800, customTipCents: null },
  },
  {
    name: "duplicate person index on one item counts once",
    input: { items: [item(999, [1, 0, 1])], peopleCount: 2, taxCents: 81, tipBasisPoints: 2000, customTipCents: null },
  },
];

const fixtures = cases.map(({ name, input }) => ({ name, input, expected: computeSplitCents(input) }));
writeFileSync(new URL("../../fixtures/split-cases.json", import.meta.url), JSON.stringify(fixtures, null, 2) + "\n");
console.log(`Wrote ${fixtures.length} cases to fixtures/split-cases.json`);
