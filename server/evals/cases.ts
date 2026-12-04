// add a case whenever the agent gets something wrong
import type { ChatTurn } from "../lib/agent.js";
import type { WireBill } from "../lib/bill.js";

export interface EvalCase {
  id: string;
  tests: string;
  bill: WireBill;
  message: string;
  userName?: string;
  history?: ChatTurn[];
  expect: {
    // final assignees by name, every item required
    items: Record<string, string[]>;
    // interchangeable items (two IPAs), only the combination has to match
    sameItems?: string[][];
    people?: string[];
    // omitted = tip shouldn't change
    tip?: { percent: number; exclude?: string[] } | { amount: number };
    // omitted = tax shouldn't change
    tax?: number;
    // should ask instead of guessing
    asks?: boolean;
  };
}

interface BillOptions {
  people?: string[];
  assigned?: Record<string, string[]>;
  tax?: string;
  tipPercent?: string;
}

// items get ids A1, A2...; people get P-<name>
function bill(items: [name: string, price: string][], opts: BillOptions = {}): WireBill {
  const people = (opts.people ?? []).map((name) => ({ id: `P-${name}`, name }));
  return {
    items: items.map(([name, price], i) => ({
      id: `A${i + 1}`,
      name,
      price,
      assignees: (opts.assigned?.[`A${i + 1}`] ?? []).map((n) => `P-${n}`),
    })),
    people,
    tax: opts.tax ?? "0.00",
    tipPercent: opts.tipPercent ?? "18",
    usesCustomTip: false,
    customTip: "0.00",
  };
}

// real receipt
const brunchItems: [string, string][] = [
  ["N/A Belini", "9.00"],        // A1
  ["Souffle Pancakes", "34.00"], // A2
  ["Berries & Cream", "12.00"],  // A3
  ["Steak N Egg", "26.00"],      // A4
  ["Surcharge (4.00%)", "3.24"], // A5
];
const brunch = (opts: BillOptions = {}) =>
  bill(brunchItems, { people: ["Rachel", "Sam"], tax: "6.53", ...opts });

const barItems: [string, string][] = [
  ["IPA", "8.00"],        // A1
  ["IPA", "8.00"],        // A2
  ["Margarita", "12.00"], // A3
  ["Nachos", "14.00"],    // A4
  ["Wings", "16.00"],     // A5
  ["Fries", "6.00"],      // A6
];
const bar = (opts: BillOptions = {}) =>
  bill(barItems, { people: ["Rachel", "Sam", "Jordan"], tax: "5.18", ...opts });

const thaiItems: [string, string][] = [
  ["Pad Thai", "15.95"],         // A1
  ["Green Curry", "16.50"],      // A2
  ["Spring Rolls", "8.00"],      // A3
  ["Thai Iced Tea", "5.00"],     // A4
  ["Thai Iced Tea", "5.00"],     // A5
  ["Mango Sticky Rice", "9.00"], // A6
];
const thai = (opts: BillOptions = {}) =>
  bill(thaiItems, { people: ["Rachel", "Alex", "Ben", "Chloe"], tax: "5.12", ...opts });

const coffee = (opts: BillOptions = {}) =>
  bill(
    [
      ["Latte", "5.25"],        // A1
      ["Cold Brew", "4.75"],    // A2
      ["Croissant", "4.00"],    // A3
      ["Matcha Latte", "6.00"], // A4
    ],
    { tax: "1.80", ...opts },
  );

const diner = (opts: BillOptions = {}) =>
  bill(
    [
      ["Cheeseburger", "15.00"], // A1
      ["Fish Tacos", "17.00"],   // A2
      ["Draft Beer", "7.00"],    // A3
      ["Draft Beer", "7.00"],    // A4
      ["Happy Hour Disc", "-4.00"], // A5
    ],
    { people: ["Rachel", "Sam"], tax: "3.36", ...opts },
  );

const R = "Rachel", S = "Sam", J = "Jordan", P = "Priya";
const AL = "Alex", B = "Ben", C = "Chloe";

export const cases: EvalCase[] = [
  // brunch
  {
    id: "brunch-demo",
    tests: "the demo: a new person, shared items, a fee, a tip",
    bill: brunch(),
    userName: R,
    message: "I had the steak and belini, Sam and Priya split the pancakes, berries and surcharge are for everyone, 20% tip",
    expect: {
      items: { A1: [R], A2: [S, P], A3: [R, S, P], A4: [R], A5: [R, S, P] },
      people: [R, S, P],
      tip: { percent: 20 },
    },
  },
  {
    id: "brunch-even",
    tests: "split everything evenly",
    bill: brunch(),
    userName: R,
    message: "just split everything evenly",
    expect: { items: { A1: [R, S], A2: [R, S], A3: [R, S], A4: [R, S], A5: [R, S] } },
  },
  {
    id: "brunch-rest",
    tests: '"I had the rest"',
    bill: brunch(),
    userName: R,
    message: "Sam had the pancakes and berries, I had the rest, split the surcharge",
    expect: { items: { A1: [R], A2: [S], A3: [S], A4: [R], A5: [R, S] } },
  },
  {
    id: "brunch-fuzzy-names",
    tests: "matching casual names to receipt abbreviations; fee defaults to everyone",
    bill: brunch(),
    userName: R,
    message: "the bellini is mine, steak and eggs is Sam's, we shared the souffle and the berries",
    expect: { items: { A1: [R], A2: [R, S], A3: [R, S], A4: [S], A5: [R, S] } },
  },
  {
    id: "brunch-typos",
    tests: "typos and shorthand",
    bill: brunch(),
    userName: R,
    message: "steak n egg = me, panckaes = sam, belini=sam, berries + surchrage everyone",
    expect: { items: { A1: [S], A2: [S], A3: [R, S], A4: [R], A5: [R, S] } },
  },
  {
    id: "brunch-tip-exclude",
    tests: "tip that leaves out the drink",
    bill: brunch(),
    userName: R,
    message: "split everything evenly, 20% tip but not on the drink",
    expect: {
      items: { A1: [R, S], A2: [R, S], A3: [R, S], A4: [R, S], A5: [R, S] },
      tip: { percent: 20, exclude: ["A1"] },
    },
  },
  {
    id: "brunch-tip-amount",
    tests: "tip as a dollar amount",
    bill: brunch(),
    userName: R,
    message: "I'll cover the steak, split everything else, tip is $15",
    expect: {
      items: { A1: [R, S], A2: [R, S], A3: [R, S], A4: [R], A5: [R, S] },
      tip: { amount: 15 },
    },
  },
  {
    id: "brunch-no-tip-change",
    tests: "leaves the tip alone when it isn't mentioned",
    bill: brunch(),
    userName: R,
    message: "Sam had the belini and steak, I had the pancakes, we split berries",
    expect: { items: { A1: [S], A2: [R], A3: [R, S], A4: [S], A5: [R, S] } },
  },
  {
    id: "brunch-clear",
    tests: "removing everyone from an item",
    bill: brunch({ assigned: { A1: [R], A2: [S], A3: [R, S], A4: [R], A5: [R, S] } }),
    userName: R,
    message: "actually nobody had the berries, take everyone off it",
    expect: { items: { A1: [R], A2: [S], A3: [], A4: [R], A5: [R, S] } },
  },
  {
    id: "brunch-followup",
    tests: "answering the agent's earlier question using conversation history",
    bill: brunch({ assigned: { A1: [R], A2: [S], A4: [R], A5: [R, S] } }),
    userName: R,
    history: [
      { role: "user", text: "I had the belini and steak, Sam had the pancakes, split the surcharge" },
      { role: "assistant", text: "Done! Who had the Berries & Cream?" },
    ],
    message: "Sam",
    expect: { items: { A1: [R], A2: [S], A3: [S], A4: [R], A5: [R, S] } },
  },

  // bar
  {
    id: "bar-duplicates",
    tests: "two identical items going to different people",
    bill: bar(),
    userName: R,
    message: "Jordan and I each had an IPA, Sam had the margarita and fries, we all split nachos and wings",
    expect: {
      items: { A1: [R], A2: [J], A3: [S], A4: [R, S, J], A5: [R, S, J], A6: [S] },
      sameItems: [["A1", "A2"]],
    },
  },
  {
    id: "bar-ambiguous",
    tests: "asks who had the second IPA instead of guessing",
    bill: bar(),
    userName: R,
    message: "I had an IPA and the fries, Sam had the margarita, we all split the nachos and wings",
    expect: {
      items: { A1: [R], A2: [], A3: [S], A4: [R, S, J], A5: [R, S, J], A6: [R] },
      sameItems: [["A1", "A2"]],
      asks: true,
    },
  },
  {
    id: "bar-new-person",
    tests: 'adding someone new, then "all of us" includes them',
    bill: bar(),
    userName: R,
    message: "Taylor joined us and had the fries. Everything else is split between all of us",
    expect: {
      items: {
        A1: [R, S, J, "Taylor"], A2: [R, S, J, "Taylor"], A3: [R, S, J, "Taylor"],
        A4: [R, S, J, "Taylor"], A5: [R, S, J, "Taylor"], A6: ["Taylor"],
      },
      people: [R, S, J, "Taylor"],
    },
  },
  {
    id: "bar-drinks-food",
    tests: "categories (drinks vs food) and a tip only on food",
    bill: bar(),
    userName: R,
    message: "Sam's paying for all the drinks, food is split three ways, 20% tip on the food only",
    expect: {
      items: { A1: [S], A2: [S], A3: [S], A4: [R, S, J], A5: [R, S, J], A6: [R, S, J] },
      tip: { percent: 20, exclude: ["A1", "A2", "A3"] },
    },
  },
  {
    id: "bar-followup-remove",
    tests: "a correction to an earlier split",
    bill: bar({ assigned: { A1: [R], A2: [J], A3: [S], A4: [R, S, J], A5: [R, S, J], A6: [S] } }),
    userName: R,
    history: [
      { role: "user", text: "Jordan and I each had an IPA, Sam had the margarita and fries, we all split nachos and wings" },
      { role: "assistant", text: "Rachel $25.10\nSam $33.40\nJordan $25.10" },
    ],
    message: "wait, Jordan didn't have any wings",
    expect: {
      items: { A1: [R], A2: [J], A3: [S], A4: [R, S, J], A5: [R, S], A6: [S] },
      sameItems: [["A1", "A2"]],
    },
  },

  // thai, 4 people
  {
    id: "thai-everyone-different",
    tests: "four people, each with their own items",
    bill: thai(),
    userName: R,
    message: "Alex had pad thai, Ben had green curry, Chloe and I split the spring rolls and mango sticky rice, Alex and Ben each got a thai tea",
    expect: {
      items: { A1: [AL], A2: [B], A3: [R, C], A4: [AL], A5: [B], A6: [R, C] },
      sameItems: [["A4", "A5"]],
    },
  },
  {
    id: "thai-even-tip",
    tests: "even split with a new tip percent",
    bill: thai(),
    userName: R,
    message: "split it evenly four ways, 22% tip",
    expect: {
      items: Object.fromEntries(thaiItems.map((_, i) => [`A${i + 1}`, [R, AL, B, C]])),
      tip: { percent: 22 },
    },
  },
  {
    id: "thai-left-early",
    tests: '"everyone else" excludes the person mentioned',
    bill: thai(),
    userName: R,
    message: "Ben left early, he only had the curry. Everyone else splits the rest evenly",
    expect: {
      items: { A1: [R, AL, C], A2: [B], A3: [R, AL, C], A4: [R, AL, C], A5: [R, AL, C], A6: [R, AL, C] },
    },
  },
  {
    id: "thai-tax",
    tests: "setting tax, leaving people out",
    bill: thai({ tax: "0.00" }),
    userName: R,
    message: "Alex and I split everything, tax was $5.12",
    expect: {
      items: Object.fromEntries(thaiItems.map((_, i) => [`A${i + 1}`, [R, AL]])),
      tax: 5.12,
    },
  },
  {
    id: "thai-unknown-friend",
    tests: 'asks who "my friend" is',
    bill: thai(),
    userName: R,
    message: "I had the pad thai and my friend had the curry",
    expect: { items: { A1: [R], A2: [], A3: [], A4: [], A5: [], A6: [] }, asks: true },
  },
  {
    id: "thai-mixed",
    tests: "one person with both duplicates, pairs splitting",
    bill: thai(),
    userName: R,
    message: "Everyone had some mango sticky rice, Chloe ordered both teas for herself, Alex and Ben split the pad thai and curry, spring rolls are mine",
    expect: {
      items: { A1: [AL, B], A2: [AL, B], A3: [R], A4: [C], A5: [C], A6: [R, AL, B, C] },
    },
  },

  // diner, with a discount line
  {
    id: "diner-discount-shared",
    tests: "a negative discount line split like any other item",
    bill: diner(),
    userName: R,
    message: "I had the burger, Sam had the tacos, we each had a beer, split the discount",
    expect: {
      items: { A1: [R], A2: [S], A3: [R], A4: [S], A5: [R, S] },
      sameItems: [["A3", "A4"]],
    },
  },
  {
    id: "diner-no-tip-on-beer",
    tests: "excluded items change who pays the tip, not just the amount",
    bill: diner(),
    userName: R,
    message: "Sam only had the two beers, I had the food and the discount, 20% tip but not on the beers",
    expect: {
      items: { A1: [R], A2: [R], A3: [S], A4: [S], A5: [R] },
      tip: { percent: 20, exclude: ["A3", "A4"] },
    },
  },

  // coffee, nobody on the bill yet
  {
    id: "coffee-add-everyone",
    tests: "adds the user and friends when nobody is on the bill",
    bill: coffee(),
    userName: R,
    message: "I got the latte and croissant, Mia got the cold brew, Leo got the matcha",
    expect: {
      items: { A1: [R], A2: ["Mia"], A3: [R], A4: ["Leo"] },
      people: [R, "Mia", "Leo"],
    },
  },
  {
    id: "coffee-split-two",
    tests: "adds two people and splits everything",
    bill: coffee(),
    userName: R,
    message: "Mia and I split everything",
    expect: {
      items: { A1: [R, "Mia"], A2: [R, "Mia"], A3: [R, "Mia"], A4: [R, "Mia"] },
      people: [R, "Mia"],
    },
  },
  {
    id: "coffee-no-name",
    tests: 'asks for a name when it doesn\'t know who "I" is',
    bill: coffee(),
    message: "I had the latte, Mia had the rest",
    expect: {
      items: { A1: [], A2: ["Mia"], A3: ["Mia"], A4: ["Mia"] },
      people: ["Mia"],
      asks: true,
    },
  },
];
