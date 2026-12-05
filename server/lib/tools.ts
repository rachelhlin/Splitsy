import type Anthropic from "@anthropic-ai/sdk";
import { randomUUID } from "node:crypto";
import { type Bill, computeSplit, dollars, subtotalCents, tipCents, tippableCents, toCents } from "./bill.js";
import { LIMITS, textLength } from "./validate.js";

// Claude decides who had what, all the math happens in code
export const tools: Anthropic.Tool[] = [
  {
    name: "add_people",
    description:
      "Add people to the bill. Use this when the user mentions someone who isn't in the people list yet. Returns each new person's id.",
    input_schema: {
      type: "object",
      properties: {
        names: { type: "array", items: { type: "string" }, minItems: 1 },
      },
      required: ["names"],
    },
  },
  {
    name: "set_assignments",
    description:
      "Set exactly who had each item, replacing whoever had it before. List several people to split an item evenly between them; an empty list clears it. Items you leave out are unchanged. Use item ids (i1, i2...) and person ids (p1, p2...).",
    input_schema: {
      type: "object",
      properties: {
        assignments: {
          type: "array",
          items: {
            type: "object",
            properties: {
              item_id: { type: "string" },
              person_ids: { type: "array", items: { type: "string" } },
            },
            required: ["item_id", "person_ids"],
          },
          minItems: 1,
        },
      },
      required: ["assignments"],
    },
  },
  {
    name: "set_tip",
    description:
      "Set the tip, either as a percent of the pre-tax subtotal or as a dollar amount (give exactly one). exclude_item_ids leaves items out of the tip, e.g. 'no tip on drinks': nobody is charged tip on them. It replaces the current list; leave it out to keep the current list, or pass [] to tip on everything. The server calculates every amount.",
    input_schema: {
      type: "object",
      properties: {
        percent: { type: "number", minimum: 0, maximum: 100 },
        amount: { type: "number", minimum: 0 },
        exclude_item_ids: { type: "array", items: { type: "string" } },
      },
    },
  },
  {
    name: "set_tax",
    description: "Set the total tax on the bill in dollars. Only use this if the user gives a tax amount.",
    input_schema: {
      type: "object",
      properties: { amount: { type: "number", minimum: 0 } },
      required: ["amount"],
    },
  },
  {
    name: "get_split",
    description:
      "Check each person's current total and anything nobody is assigned to. Call this before your final reply to make sure nothing is left over. Don't repeat the dollar amounts in your reply: the app shows everyone's totals under it.",
    input_schema: { type: "object", properties: {} },
  },
];

export class ToolError extends Error {}

// Claude sees short ids (i1, p1) instead of UUIDs, it copies them way more reliably
export class BillSession {
  readonly actions: string[] = [];
  private readonly realId = new Map<string, string>();
  private readonly shortId = new Map<string, string>();
  private peopleCount = 0;

  constructor(readonly bill: Bill) {
    bill.items.forEach((item, i) => this.alias(item.id, `i${i + 1}`));
    bill.people.forEach((person) => this.alias(person.id, `p${++this.peopleCount}`));
  }

  private alias(real: string, short: string) {
    this.realId.set(short, real);
    this.shortId.set(real, short);
  }

  private nameOf(realId: string): string {
    return this.bill.people.find((p) => p.id === realId)?.name ?? realId;
  }

  private item(shortId: string) {
    const item = this.bill.items.find((it) => it.id === this.realId.get(shortId));
    if (!item) {
      const valid = this.bill.items.map((it) => this.shortId.get(it.id)).join(", ");
      throw new ToolError(`Unknown item id "${shortId}". Valid item ids: ${valid}`);
    }
    return item;
  }

  private person(shortId: string): string {
    const id = this.realId.get(shortId);
    if (!id || !this.bill.people.some((p) => p.id === id)) {
      const valid = this.bill.people.map((p) => `${this.shortId.get(p.id)} (${p.name})`).join(", ");
      throw new ToolError(`Unknown person id "${shortId}". Valid person ids: ${valid || "none yet, use add_people"}`);
    }
    return id;
  }

  view() {
    return {
      people: this.bill.people.map((p) => ({ id: this.shortId.get(p.id), name: p.name })),
      items: this.bill.items.map((it) => ({
        id: this.shortId.get(it.id),
        name: it.name,
        price: dollars(it.priceCents),
        had_by: it.assignees.map((a) => this.nameOf(a)),
        ...(it.excludedFromTip ? { left_out_of_tip: true } : {}),
      })),
      subtotal: dollars(subtotalCents(this.bill)),
      tax: dollars(this.bill.taxCents),
      tip: this.bill.usesCustomTip
        ? `$${dollars(this.bill.customTipCents)} (fixed amount)`
        : `${this.bill.tipPercent}% of $${dollars(tippableCents(this.bill))} = $${dollars(tipCents(this.bill))}`,
    };
  }

  run(name: string, input: Record<string, unknown>): unknown {
    switch (name) {
      case "add_people":
        return this.addPeople(input?.names);
      case "set_assignments":
        return this.setAssignments(input?.assignments);
      case "set_tip":
        return this.setTip(input ?? {});
      case "set_tax":
        return this.setTax(input?.amount);
      case "get_split":
        return computeSplit(this.bill);
      default:
        throw new ToolError(`Unknown tool "${name}"`);
    }
  }

  private addPeople(names: unknown) {
    if (!Array.isArray(names) || names.length === 0) throw new ToolError("names must be a non-empty list");
    const clean = names.map((raw) => (typeof raw === "string" ? raw.trim() : ""));
    if (clean.some((n) => n.length === 0 || textLength(n) > LIMITS.nameLength)) {
      throw new ToolError(`Each name must be 1-${LIMITS.nameLength} characters`);
    }
    const newCount = new Set(clean.filter((n) => !this.bill.people.some((p) => p.name.toLowerCase() === n.toLowerCase())).map((n) => n.toLowerCase())).size;
    if (this.bill.people.length + newCount > LIMITS.people) {
      throw new ToolError(`A bill can have at most ${LIMITS.people} people`);
    }
    const added = clean.map((name) => {
      const existing = this.bill.people.find((p) => p.name.toLowerCase() === name.toLowerCase());
      if (existing) return { id: this.shortId.get(existing.id), name: existing.name, note: "already on the bill" };
      const person = { id: randomUUID(), name };
      this.bill.people.push(person);
      const short = `p${++this.peopleCount}`;
      this.alias(person.id, short);
      this.actions.push(`Added ${name}`);
      return { id: short, name };
    });
    return { added };
  }

  private setAssignments(assignments: unknown) {
    if (!Array.isArray(assignments) || assignments.length === 0) {
      throw new ToolError("assignments must be a non-empty list");
    }
    // validate everything first so a bad id doesn't half-apply
    const resolved = assignments.map((a) => {
      if (!a || typeof a.item_id !== "string" || !Array.isArray(a.person_ids)) {
        throw new ToolError("Each assignment needs an item_id and a person_ids list");
      }
      return {
        item: this.item(a.item_id),
        people: [...new Set((a.person_ids as unknown[]).map((p) => this.person(String(p))))],
      };
    });
    for (const { item, people } of resolved) {
      item.assignees = people;
      const who = people.map((p) => this.nameOf(p));
      this.actions.push(
        who.length === 0
          ? `Cleared ${item.name}`
          : who.length === 1
            ? `${item.name} → ${who[0]}`
            : `${item.name} split between ${who.join(", ")}`,
      );
    }
    return { ok: true, updated: resolved.length };
  }

  private setTip(input: Record<string, unknown>) {
    const { percent, amount, exclude_item_ids: exclude } = input;
    const hasPercent = percent !== undefined && percent !== null;
    const hasAmount = amount !== undefined && amount !== null;
    if (hasPercent === hasAmount) throw new ToolError("Give exactly one of percent or amount");
    if (hasPercent && (typeof percent !== "number" || !Number.isFinite(percent) || percent < 0 || percent > 100)) {
      throw new ToolError("percent must be a number from 0 to 100");
    }
    if (hasAmount && (typeof amount !== "number" || !Number.isFinite(amount) || amount < 0 || toCents(amount) > LIMITS.maxMoneyCents)) {
      throw new ToolError("amount must be a dollar amount of 0 or more");
    }
    if (exclude !== undefined && !Array.isArray(exclude)) throw new ToolError("exclude_item_ids must be a list");

    // resolve ids before changing anything
    const excluded = exclude === undefined ? null : new Set((exclude as unknown[]).map((id) => this.item(String(id))));
    if (excluded) for (const item of this.bill.items) item.excludedFromTip = excluded.has(item);

    if (hasAmount) {
      this.bill.usesCustomTip = true;
      this.bill.customTipCents = toCents(amount as number);
    } else {
      this.bill.usesCustomTip = false;
      this.bill.tipPercent = Math.round((percent as number) * 100) / 100;
    }

    const left = this.bill.items.filter((it) => it.excludedFromTip).map((it) => it.name);
    const what = hasAmount ? `$${dollars(this.bill.customTipCents)}` : `${this.bill.tipPercent}%`;
    this.actions.push(left.length ? `Tip set to ${what}, not on ${left.join(", ")}` : `Tip set to ${what}`);
    return { tip: dollars(tipCents(this.bill)), tipped_on: dollars(tippableCents(this.bill)), left_out_of_tip: left };
  }

  private setTax(amount: unknown) {
    if (typeof amount !== "number" || !Number.isFinite(amount) || amount < 0 || toCents(amount) > LIMITS.maxMoneyCents) {
      throw new ToolError("amount must be a dollar amount of 0 or more");
    }
    this.bill.taxCents = toCents(amount);
    this.actions.push(`Tax set to $${dollars(this.bill.taxCents)}`);
    return { tax: dollars(this.bill.taxCents) };
  }
}
