// The bill as the iPhone app sends it. Money is sent as strings ("12.99")
// so no precision is lost converting between Swift's Decimal and JSON numbers.
export interface WireItem {
  id: string;
  name: string;
  price: string;
  assignees: string[];
}

export interface WirePerson {
  id: string;
  name: string;
}

export interface WireBill {
  items: WireItem[];
  people: WirePerson[];
  tax: string;
  tipPercent: string;
  usesCustomTip: boolean;
  customTip: string;
}

// Inside the server, money is whole cents so the math is exact.
export interface Item {
  id: string;
  name: string;
  priceCents: number;
  assignees: string[];
}

export interface Bill {
  items: Item[];
  people: WirePerson[];
  taxCents: number;
  tipPercent: number;
  usesCustomTip: boolean;
  customTipCents: number;
}

export function toCents(value: string | number): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) throw new Error(`"${value}" is not a dollar amount`);
  return Math.round(n * 100);
}

export const dollars = (cents: number): string => (cents / 100).toFixed(2);

export function fromWire(wire: WireBill): Bill {
  return {
    items: wire.items.map((it) => ({
      id: it.id,
      name: it.name,
      priceCents: toCents(it.price),
      assignees: [...it.assignees],
    })),
    people: wire.people.map((p) => ({ ...p })),
    taxCents: toCents(wire.tax),
    tipPercent: Number(wire.tipPercent) || 0,
    usesCustomTip: wire.usesCustomTip,
    customTipCents: toCents(wire.customTip || 0),
  };
}

export function toWire(bill: Bill): WireBill {
  return {
    items: bill.items.map((it) => ({
      id: it.id,
      name: it.name,
      price: dollars(it.priceCents),
      assignees: [...it.assignees],
    })),
    people: bill.people.map((p) => ({ ...p })),
    tax: dollars(bill.taxCents),
    tipPercent: String(bill.tipPercent),
    usesCustomTip: bill.usesCustomTip,
    customTip: dollars(bill.customTipCents),
  };
}

export const subtotalCents = (bill: Bill): number =>
  bill.items.reduce((sum, it) => sum + it.priceCents, 0);

/** Tip is on the pre-tax subtotal, same as the app. */
export function tipCents(bill: Bill): number {
  return bill.usesCustomTip
    ? bill.customTipCents
    : Math.round((subtotalCents(bill) * bill.tipPercent) / 100);
}

export interface PersonSplit {
  name: string;
  items: string[];
  subtotal: string;
  tax: string;
  tip: string;
  total: string;
}

export interface Split {
  people: PersonSplit[];
  unassignedItems: string[];
  billTotal: string;
}

/**
 * Same rules as the app: each person pays for their items (shared items split
 * evenly), plus tax and tip in proportion to their share of the subtotal.
 * Totals are rounded so they add up exactly, with leftover pennies going to
 * whoever lost the most to rounding.
 */
export function computeSplit(bill: Bill): Split {
  const subtotal = subtotalCents(bill);
  const tip = tipCents(bill);
  const subs = new Map<string, number>();
  const itemNames = new Map<string, string[]>();

  for (const item of bill.items) {
    const n = item.assignees.length;
    if (n === 0) continue;
    for (const personId of item.assignees) {
      subs.set(personId, (subs.get(personId) ?? 0) + item.priceCents / n);
      const label = n > 1 ? `${item.name} (1/${n})` : item.name;
      itemNames.set(personId, [...(itemNames.get(personId) ?? []), label]);
    }
  }

  const exact = bill.people.map((p) => {
    const sub = subs.get(p.id) ?? 0;
    const ratio = subtotal === 0 ? 0 : sub / subtotal;
    return { sub, tax: bill.taxCents * ratio, tip: tip * ratio };
  });
  const totals = allocateCents(exact.map((e) => e.sub + e.tax + e.tip));

  return {
    people: bill.people.map((p, i) => ({
      name: p.name,
      items: itemNames.get(p.id) ?? [],
      subtotal: dollars(Math.round(exact[i].sub)),
      tax: dollars(Math.round(exact[i].tax)),
      tip: dollars(Math.round(exact[i].tip)),
      total: dollars(totals[i]),
    })),
    unassignedItems: bill.items.filter((it) => it.assignees.length === 0).map((it) => it.name),
    billTotal: dollars(subtotal + bill.taxCents + tip),
  };
}

/** Rounds amounts (in fractional cents) to whole cents that add up to the rounded total. */
export function allocateCents(amounts: number[]): number[] {
  const target = Math.round(amounts.reduce((a, b) => a + b, 0));
  const result = amounts.map((a) => Math.floor(a + 1e-9));
  let leftover = target - result.reduce((a, b) => a + b, 0);
  const order = amounts
    .map((a, i) => ({ i, remainder: a - result[i] }))
    .sort((x, y) => y.remainder - x.remainder);
  for (let k = 0; leftover > 0 && order.length > 0; k++, leftover--) {
    result[order[k % order.length].i] += 1;
  }
  return result;
}
