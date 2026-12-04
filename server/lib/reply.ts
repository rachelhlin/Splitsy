// The app shows every amount from its own math, so the reply is only there to say what
// changed or ask a question. Claude is told not to quote amounts; if it does anyway, those
// sentences are dropped rather than checked, since checking an amount means knowing who
// it belongs to.
const AMOUNT = /\$\s?\d|\d+\.\d{2}\b/;

export function stripAmounts(text: string): { reply: string; removed: boolean } {
  const trimmed = text.trim();
  if (!AMOUNT.test(trimmed)) return { reply: trimmed, removed: false };
  const kept = trimmed
    .split(/(?<=[.?!])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s && !AMOUNT.test(s));
  return { reply: kept.length ? kept.join(" ") : "Done. Everyone's totals are below.", removed: true };
}
