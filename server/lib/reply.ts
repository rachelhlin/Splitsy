import { type Bill, splitCents, toCents } from "./bill.js";

const AMOUNT = /\$\s?(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)/g;

// every amount the reply is allowed to mention
export function knownAmounts(bill: Bill): Set<number> {
  const split = splitCents(bill);
  const known = new Set<number>([split.subtotal, split.tip, split.total, bill.taxCents, split.tippableSubtotal]);
  for (const p of split.people) {
    for (const v of [p.subtotal, p.tax, p.tip, p.total]) known.add(v);
    for (const [, cents] of p.items) known.add(cents);
  }
  for (const it of bill.items) known.add(Math.abs(it.priceCents));
  if (bill.usesCustomTip) known.add(bill.customTipCents);
  return known;
}

export function wrongAmounts(text: string, bill: Bill): string[] {
  const known = knownAmounts(bill);
  const wrong: string[] = [];
  for (const m of text.matchAll(AMOUNT)) {
    const cents = toCents(m[1].replace(/,/g, ""));
    if (!known.has(cents)) wrong.push(m[0]);
  }
  return wrong;
}

// The app shows the totals itself. If the reply quotes an amount we didn't calculate,
// replace it but keep any question.
export function safeReply(text: string, bill: Bill): { reply: string; replaced: boolean } {
  const trimmed = text.trim();
  if (wrongAmounts(trimmed, bill).length === 0) return { reply: trimmed, replaced: false };
  const questions = trimmed
    .split(/(?<=[.?!])\s+|\n+/)
    .filter((s) => s.trim().endsWith("?") && wrongAmounts(s, bill).length === 0);
  return { reply: ["Done. Everyone's totals are below.", ...questions].join(" "), replaced: true };
}
