// Try the agent from your terminal, no app needed:
//   npm run try -- "I had the steak, Sam and Priya split the pancakes, everyone shares the rest, 20% tip"
import { computeSplit, fromWire, type WireBill } from "../lib/bill.js";
import { runAgent } from "../lib/agent.js";

// The Morning Glory receipt.
const bill: WireBill = {
  items: [
    { id: "A1", name: "N/A Belini", price: "9.00", assignees: [] },
    { id: "A2", name: "Souffle Pancakes", price: "34.00", assignees: [] },
    { id: "A3", name: "Berries & Cream", price: "12.00", assignees: [] },
    { id: "A4", name: "Steak N Egg", price: "26.00", assignees: [] },
    { id: "A5", name: "Surcharge (4.00%)", price: "3.24", assignees: [] },
  ],
  people: [
    { id: "B1", name: "Rachel" },
    { id: "B2", name: "Sam" },
  ],
  tax: "6.53",
  tipPercent: "18",
  usesCustomTip: false,
  customTip: "0",
};

const message =
  process.argv.slice(2).join(" ") ||
  "I had the steak and the belini, Sam and Priya split the pancakes, berries are for everyone, 20% tip";

const started = Date.now();
const result = await runAgent({ bill, message, userName: "Rachel" });

console.log(`\nYou: ${message}\n`);
console.log("Actions:");
for (const action of result.actions) console.log(`  • ${action}`);
console.log(`\nReply:\n${result.reply}\n`);
console.log("Split computed from the returned bill:");
for (const p of computeSplit(fromWire(result.bill)).people) {
  console.log(`  ${p.name.padEnd(10)} $${p.total}   ${p.items.join(", ")}`);
}
console.log(`\n(${((Date.now() - started) / 1000).toFixed(1)}s)`);
