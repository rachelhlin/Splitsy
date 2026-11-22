import type Anthropic from "@anthropic-ai/sdk";
import { randomUUID } from "node:crypto";
import { type Bill, computeSplit, dollars, subtotalCents, tipCents, toCents } from "./bill.js";

/** The tools Claude can call. Claude decides *who* had *what*; all money math happens in code. */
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
      "Set the tip, either as a percent of the pre-tax subtotal or as a dollar amount (give exactly one). Use exclude_item_ids to leave items out of the tip, e.g. 'no tip on drinks'. The server calculates the amount.",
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
      "Get each person's current total and any items nobody is assigned to. Call this before your final reply and quote these numbers. Never calculate totals yourself.",
    input_schema: { type: "object", properties: {} },
  },
];

export class ToolError extends Error {}

/**
 * Holds the bill while the agent works on it. Claude sees short ids (i1, p1)
 * instead of long UUIDs, which it copies much more reliably.
 */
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

  /** The bill as Claude sees it at the start of the request. */
  view() {
    return {
      people: this.bill.people.map((p) => ({ id: this.shortId.get(p.id), name: p.name })),
      items: this.bill.items.map((it) => ({
        id: this.shortId.get(it.id),
        name: it.name,
        price: dollars(it.priceCents),
        had_by: it.assignees.map((a) => this.nameOf(a)),
      })),
      subtotal: dollars(subtotalCents(this.bill)),
      tax: dollars(this.bill.taxCents),
      tip: this.bill.usesCustomTip
        ? `$${dollars(this.bill.customTipCents)} (fixed amount)`
        : `${this.bill.tipPercent}% = $${dollars(tipCents(this.bill))}`,
    };
  }

  /** Runs one tool call and returns the result Claude will see. */
  run(name: string, input: Record<string, unknown>): unknown {
    switch (name) {
      case "add_people":
        return this.addPeople(input.names as string[]);
      case "set_assignments":
        return this.setAssignments(input.assignments as { item_id: string; person_ids: string[] }[]);
      case "set_tip":
        return this.setTip(input as { percent?: number; amount?: number; exclude_item_ids?: string[] });
      case "set_tax":
        return this.setTax(input.amount as number);
      case "get_split":
        return computeSplit(this.bill);
      default:
        throw new ToolError(`Unknown tool "${name}"`);
    }
  }

  private addPeople(names: string[]) {
    if (!Array.isArray(names) || names.length === 0) throw new ToolError("names must be a non-empty list");
    const added = names.map((raw) => {
      const name = String(raw).trim();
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

  private setAssignments(assignments: { item_id: string; person_ids: string[] }[]) {
    if (!Array.isArray(assignments) || assignments.length === 0) {
      throw new ToolError("assignments must be a non-empty list");
    }
    // Check everything first, so a bad id doesn't leave the bill half-changed.
    const resolved = assignments.map((a) => ({
      item: this.item(a.item_id),
      people: [...new Set((a.person_ids ?? []).map((p) => this.person(p)))],
    }));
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

  private setTip(input: { percent?: number; amount?: number; exclude_item_ids?: string[] }) {
    const hasPercent = typeof input.percent === "number";
    const hasAmount = typeof input.amount === "number";
    if (hasPercent === hasAmount) throw new ToolError("Give exactly one of percent or amount");

    if (hasAmount) {
      this.bill.usesCustomTip = true;
      this.bill.customTipCents = toCents(input.amount!);
      this.actions.push(`Tip set to $${dollars(this.bill.customTipCents)}`);
      return { tip: dollars(this.bill.customTipCents) };
    }

    const percent = input.percent!;
    const excluded = (input.exclude_item_ids ?? []).map((id) => this.item(id));
    if (excluded.length === 0) {
      this.bill.usesCustomTip = false;
      this.bill.tipPercent = percent;
      this.actions.push(`Tip set to ${percent}%`);
      return { tip: dollars(tipCents(this.bill)) };
    }

    // A percent of only some items becomes a fixed amount, which the app already supports.
    const excludedCents = excluded.reduce((sum, it) => sum + it.priceCents, 0);
    const base = subtotalCents(this.bill) - excludedCents;
    this.bill.usesCustomTip = true;
    this.bill.customTipCents = Math.round((base * percent) / 100);
    const names = excluded.map((it) => it.name).join(", ");
    this.actions.push(`Tip: ${percent}% of $${dollars(base)} (not on ${names}) = $${dollars(this.bill.customTipCents)}`);
    return { tip: dollars(this.bill.customTipCents), tipped_on: dollars(base) };
  }

  private setTax(amount: number) {
    this.bill.taxCents = toCents(amount);
    this.actions.push(`Tax set to $${dollars(this.bill.taxCents)}`);
    return { tax: dollars(this.bill.taxCents) };
  }
}
