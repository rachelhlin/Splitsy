// Split engine, all integer cents. Same algorithm as Splitsy/Models/SplitMath.swift;
// both are tested against fixtures/split-cases.json, so keep them in sync.
//
// - each item's cents are split between its people, extra cents rotate per item
// - tax is shared by subtotal, tip by tippable subtotal (unassigned keeps its share)
// - largest remainder rounding (ties to the earlier person) so everything adds up exactly

export interface SplitItem {
  cents: number;
  // person indexes
  people: number[];
  excludedFromTip: boolean;
}

export interface SplitInput {
  items: SplitItem[];
  peopleCount: number;
  taxCents: number;
  // 18% = 1800, 17.5% = 1750
  tipBasisPoints: number;
  // null = use tipBasisPoints
  customTipCents: number | null;
}

export interface PersonResult {
  // [itemIndex, cents]
  items: [number, number][];
  subtotal: number;
  tax: number;
  tip: number;
  total: number;
}

export interface SplitResult {
  people: PersonResult[];
  subtotal: number;
  tippableSubtotal: number;
  tip: number;
  total: number;
  // unassigned items plus their tax and tip
  unassigned: { subtotal: number; tax: number; tip: number; total: number };
}

// floor division, remainder always 0..d-1
export function floorDiv(n: number, d: number): [number, number] {
  const q = Math.floor(n / d);
  return [q, n - q * d];
}

// round half away from zero
export function roundDiv(n: number, d: number): number {
  const sign = Math.sign(n) * Math.sign(d);
  const [q, r] = floorDiv(Math.abs(n), Math.abs(d));
  return sign * (2 * r >= Math.abs(d) ? q + 1 : q);
}

export function tipCents(input: SplitInput): number {
  if (input.customTipCents !== null) return input.customTipCents;
  const tippable = input.items.reduce((s, it) => s + (it.excludedFromTip ? 0 : it.cents), 0);
  return Math.max(0, roundDiv(tippable * input.tipBasisPoints, 10_000));
}

// largest remainder method, ties go to the lower index.
// if total is 0 everything goes to the last bucket (unassigned)
export function allocate(amount: number, weights: number[], total: number): number[] {
  if (total <= 0) return weights.map((_, i) => (i === weights.length - 1 ? amount : 0));
  const parts = weights.map((w) => floorDiv(amount * w, total));
  const result = parts.map(([q]) => q);
  let leftover = amount - result.reduce((a, b) => a + b, 0);
  const order = parts
    .map(([, r], i) => ({ i, r }))
    .sort((a, b) => b.r - a.r || a.i - b.i);
  for (let k = 0; leftover > 0; k++, leftover--) result[order[k % order.length].i] += 1;
  return result;
}

export function computeSplitCents(input: SplitInput): SplitResult {
  const n = input.peopleCount;
  const people: PersonResult[] = Array.from({ length: n }, () => ({ items: [], subtotal: 0, tax: 0, tip: 0, total: 0 }));
  const tippableByPerson = new Array<number>(n).fill(0);
  let unassignedSubtotal = 0;
  let unassignedTippable = 0;

  input.items.forEach((item, itemIndex) => {
    const who = [...new Set(item.people)].filter((p) => p >= 0 && p < n).sort((a, b) => a - b);
    if (who.length === 0) {
      unassignedSubtotal += item.cents;
      if (!item.excludedFromTip) unassignedTippable += item.cents;
      return;
    }
    const [base, extra] = floorDiv(item.cents, who.length);
    who.forEach((p, k) => {
      // rotate the extra cents between people
      const position = (k - (itemIndex % who.length) + who.length) % who.length;
      const cents = base + (position < extra ? 1 : 0);
      people[p].items.push([itemIndex, cents]);
      people[p].subtotal += cents;
      if (!item.excludedFromTip) tippableByPerson[p] += cents;
    });
  });

  const subtotal = input.items.reduce((s, it) => s + it.cents, 0);
  const tippableSubtotal = input.items.reduce((s, it) => s + (it.excludedFromTip ? 0 : it.cents), 0);
  const tip = tipCents(input);

  const byItems = [...people.map((p) => p.subtotal), unassignedSubtotal];
  const tax = allocate(input.taxCents, byItems, subtotal);
  // fixed tip but nothing tippable: fall back to subtotal
  const tips = tippableSubtotal > 0
    ? allocate(tip, [...tippableByPerson, unassignedTippable], tippableSubtotal)
    : allocate(tip, byItems, subtotal);

  people.forEach((p, i) => {
    p.tax = tax[i];
    p.tip = tips[i];
    p.total = p.subtotal + p.tax + p.tip;
  });
  const u = { subtotal: unassignedSubtotal, tax: tax[n], tip: tips[n], total: 0 };
  u.total = u.subtotal + u.tax + u.tip;

  return { people, subtotal, tippableSubtotal, tip, total: subtotal + input.taxCents + tip, unassigned: u };
}
