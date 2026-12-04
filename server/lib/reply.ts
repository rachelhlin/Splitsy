// The app shows every total from its own math, so the reply is only there to say what
// changed or ask a question. Claude is told not to quote amounts. If it does, a sentence
// is kept only when every amount in it is already on the bill (an item price, the tax or
// a fixed tip), like "the $14 burger or the $16 one?". Anything else could be a total
// Claude worked out itself, so that sentence is dropped.
const AMOUNT = /\$\s?(\d[\d,]*(?:\.\d{1,2})?)|(\d[\d,]*\.\d{2})\b/g;

const toCents = (text: string) => Math.round(Number(text.replace(/,/g, "")) * 100);

function onlyKnownAmounts(sentence: string, known: Set<number>): boolean {
  for (const m of sentence.matchAll(AMOUNT)) {
    if (!known.has(toCents(m[1] ?? m[2]))) return false;
  }
  return true;
}

export function stripAmounts(
  text: string,
  known: number[] = [],
  changed = true,
): { reply: string; removed: boolean } {
  const trimmed = text.trim();
  const allowed = new Set(known);
  if (onlyKnownAmounts(trimmed, allowed)) return { reply: trimmed, removed: false };
  const kept = trimmed
    .split(/(?<=[.?!])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s && onlyKnownAmounts(s, allowed));
  const fallback = changed ? "Done. Everyone's totals are below." : "Everyone's current totals are below.";
  return { reply: kept.length ? kept.join(" ") : fallback, removed: true };
}
