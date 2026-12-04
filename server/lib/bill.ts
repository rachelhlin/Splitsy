import { computeSplitCents, type SplitResult, tipCents as splitTipCents } from "./split.js";

// wire format from the app (money as strings to avoid float issues)
export interface WireItem {
  id: string;
  name: string;
  price: string;
  assignees: string[];
  // optional for older app builds
  excludedFromTip?: boolean;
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

// everything's in cents internally
export interface Item {
  id: string;
  name: string;
  priceCents: number;
  assignees: string[];
  excludedFromTip: boolean;
}

export interface Bill {
  items: Item[];
  people: WirePerson[];
  taxCents: number;
  tipPercent: number;
  usesCustomTip: boolean;
  customTipCents: number;
}

const MONEY = /^(-)?(\d{1,9})(?:\.(\d{1,2}))?$/;

// strings parse exactly, numbers (from Claude) round half away from zero
export function toCents(value: string | number): number {
  if (typeof value === "string") {
    const m = MONEY.exec(value.trim());
    if (!m) throw new Error(`"${value}" is not a dollar amount`);
    const cents = Number(m[2]) * 100 + Number((m[3] ?? "").padEnd(2, "0"));
    return m[1] ? -cents : cents;
  }
  if (!Number.isFinite(value)) throw new Error(`"${value}" is not a dollar amount`);
  // toFixed because 1.005 * 100 = 100.49999...
  const scaled = Number((Math.abs(value) * 100).toFixed(6));
  return Math.sign(value) * Math.round(scaled);
}

export const dollars = (cents: number): string => {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
};

// 18 -> 1800, 17.5 -> 1750
export const basisPoints = (percent: number): number => Math.round(Number((percent * 100).toFixed(6)));

export function fromWire(wire: WireBill): Bill {
  return {
    items: wire.items.map((it) => ({
      id: it.id,
      name: it.name,
      priceCents: toCents(it.price),
      assignees: [...it.assignees],
      excludedFromTip: it.excludedFromTip === true,
    })),
    people: wire.people.map((p) => ({ ...p })),
    taxCents: toCents(wire.tax),
    tipPercent: Number(wire.tipPercent) || 0,
    usesCustomTip: wire.usesCustomTip,
    customTipCents: toCents(wire.customTip || "0"),
  };
}

export function toWire(bill: Bill): WireBill {
  return {
    items: bill.items.map((it) => ({
      id: it.id,
      name: it.name,
      price: dollars(it.priceCents),
      assignees: [...it.assignees],
      excludedFromTip: it.excludedFromTip,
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

export const tippableCents = (bill: Bill): number =>
  bill.items.reduce((sum, it) => sum + (it.excludedFromTip ? 0 : it.priceCents), 0);

function splitInput(bill: Bill) {
  const index = new Map(bill.people.map((p, i) => [p.id, i]));
  return {
    items: bill.items.map((it) => ({
      cents: it.priceCents,
      people: it.assignees.map((id) => index.get(id) ?? -1),
      excludedFromTip: it.excludedFromTip,
    })),
    peopleCount: bill.people.length,
    taxCents: bill.taxCents,
    tipBasisPoints: basisPoints(bill.tipPercent),
    customTipCents: bill.usesCustomTip ? bill.customTipCents : null,
  };
}

export const tipCents = (bill: Bill): number => splitTipCents(splitInput(bill));

export const splitCents = (bill: Bill): SplitResult => computeSplitCents(splitInput(bill));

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
  itemsLeftOutOfTip: string[];
  tax: string;
  tip: string;
  billTotal: string;
}

// used by get_split and the evals
export function computeSplit(bill: Bill): Split {
  const result = splitCents(bill);
  return {
    people: bill.people.map((p, i) => {
      const r = result.people[i];
      return {
        name: p.name,
        items: r.items.map(([itemIndex]) => {
          const item = bill.items[itemIndex];
          const n = new Set(item.assignees).size;
          return n > 1 ? `${item.name} (1/${n})` : item.name;
        }),
        subtotal: dollars(r.subtotal),
        tax: dollars(r.tax),
        tip: dollars(r.tip),
        total: dollars(r.total),
      };
    }),
    unassignedItems: bill.items.filter((it) => it.assignees.length === 0).map((it) => it.name),
    itemsLeftOutOfTip: bill.items.filter((it) => it.excludedFromTip).map((it) => it.name),
    tax: dollars(bill.taxCents),
    tip: dollars(result.tip),
    billTotal: dollars(result.total),
  };
}
