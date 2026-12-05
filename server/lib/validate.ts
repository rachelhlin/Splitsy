import type { ChatTurn } from "./agent.js";
import { type WireBill, toCents } from "./bill.js";

// also keeps the math in split.ts well under MAX_SAFE_INTEGER
export const LIMITS = {
  items: 100,
  people: 30,
  idLength: 64,
  itemNameLength: 100,
  nameLength: 40,
  messageLength: 1000,
  historyTurns: 20,
  historyTextLength: 2000,
  maxMoneyCents: 1_000_000, // $10,000 for any one price, tax or tip
  maxBillCents: 2_000_000, // $20,000 for all items together
  imageBase64Length: 4_000_000, // about 3 MB of JPEG
  ocrRows: 150,
  ocrRowLength: 200,
} as const;

export class ValidationError extends Error {}

const fail = (msg: string): never => {
  throw new ValidationError(msg);
};

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

// Counts characters the way Swift does, so "🍔" is 1, not 2. The app cuts names to 40 Swift
// characters, and names with emoji were being rejected here as too long.
const segmenter = new Intl.Segmenter();
export const textLength = (s: string): number => {
  let n = 0;
  for (const _ of segmenter.segment(s)) n++;
  return n;
};

function str(v: unknown, field: string, max: number, { min = 1, trim = true } = {}): string {
  if (typeof v !== "string") fail(`${field} must be text`);
  const s = trim ? (v as string).trim() : (v as string);
  const length = textLength(s);
  if (length < min || length > max) fail(`${field} must be ${min}-${max} characters`);
  return s;
}

function money(v: unknown, field: string, { allowNegative = false } = {}): string {
  if (typeof v !== "string") fail(`${field} must be a dollar amount like "12.50"`);
  let cents = 0;
  try {
    cents = toCents(v as string);
  } catch {
    fail(`${field} must be a dollar amount like "12.50"`);
  }
  if (!allowNegative && cents < 0) fail(`${field} can't be negative`);
  if (Math.abs(cents) > LIMITS.maxMoneyCents) fail(`${field} is too large`);
  return (v as string).trim();
}

const ID = /^[A-Za-z0-9_-]+$/;

function id(v: unknown, field: string): string {
  const s = str(v, field, LIMITS.idLength);
  if (!ID.test(s)) fail(`${field} has invalid characters`);
  return s;
}

export function validateBill(v: unknown): WireBill {
  if (!isObject(v)) return fail("Missing bill.");
  const { items, people } = v;
  if (!Array.isArray(people) || people.length > LIMITS.people) fail(`A bill can have at most ${LIMITS.people} people.`);
  if (!Array.isArray(items) || items.length > LIMITS.items) fail(`A bill can have at most ${LIMITS.items} items.`);

  const personIds = new Set<string>();
  const cleanPeople = (people as unknown[]).map((p, i) => {
    if (!isObject(p)) return fail(`people[${i}] is invalid`);
    const pid = id(p.id, `people[${i}].id`);
    if (personIds.has(pid)) fail(`Duplicate person id ${pid}`);
    personIds.add(pid);
    return { id: pid, name: str(p.name, `people[${i}].name`, LIMITS.nameLength) };
  });

  const itemIds = new Set<string>();
  let billCents = 0;
  const cleanItems = (items as unknown[]).map((it, i) => {
    if (!isObject(it)) return fail(`items[${i}] is invalid`);
    const iid = id(it.id, `items[${i}].id`);
    if (itemIds.has(iid)) fail(`Duplicate item id ${iid}`);
    itemIds.add(iid);
    const price = money(it.price, `items[${i}].price`, { allowNegative: true });
    billCents += Math.abs(toCents(price));
    if (!Array.isArray(it.assignees) || it.assignees.length > LIMITS.people) fail(`items[${i}].assignees must be a list`);
    const assignees = (it.assignees as unknown[]).map((a, k) => {
      const aid = id(a, `items[${i}].assignees[${k}]`);
      if (!personIds.has(aid)) fail(`items[${i}] is assigned to an unknown person`);
      return aid;
    });
    if (it.excludedFromTip !== undefined && typeof it.excludedFromTip !== "boolean") {
      fail(`items[${i}].excludedFromTip must be true or false`);
    }
    return {
      id: iid,
      name: str(it.name, `items[${i}].name`, LIMITS.itemNameLength, { min: 0 }),
      price,
      assignees: [...new Set(assignees)],
      excludedFromTip: it.excludedFromTip === true,
    };
  });
  if (billCents > LIMITS.maxBillCents) fail("That bill is too large.");

  const tipPercent = typeof v.tipPercent === "string" ? v.tipPercent.trim() : "";
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(tipPercent) || Number(tipPercent) > 100) fail("tipPercent must be 0-100");
  if (typeof v.usesCustomTip !== "boolean") fail("usesCustomTip must be true or false");

  return {
    items: cleanItems,
    people: cleanPeople,
    tax: money(v.tax, "tax"),
    tipPercent,
    usesCustomTip: v.usesCustomTip as boolean,
    customTip: money(v.customTip ?? "0", "customTip"),
  };
}

export interface ValidAgentRequest {
  bill: WireBill;
  message: string;
  history: ChatTurn[];
  userName?: string;
}

export function validateAgentRequest(v: unknown): ValidAgentRequest {
  if (!isObject(v)) return fail("The request body must be a JSON object.");
  const message = str(v.message, "message", LIMITS.messageLength);
  let history: ChatTurn[] = [];
  if (v.history !== undefined) {
    if (!Array.isArray(v.history) || v.history.length > LIMITS.historyTurns) fail(`history can have at most ${LIMITS.historyTurns} turns`);
    history = (v.history as unknown[]).map((t, i) => {
      if (!isObject(t) || (t.role !== "user" && t.role !== "assistant")) return fail(`history[${i}] is invalid`);
      return { role: t.role, text: str(t.text, `history[${i}].text`, LIMITS.historyTextLength, { min: 0 }) };
    });
  }
  let userName: string | undefined;
  if (v.userName !== undefined && v.userName !== null && v.userName !== "") {
    userName = str(v.userName, "userName", LIMITS.nameLength);
  }
  return { bill: validateBill(v.bill), message, history, userName };
}

export interface ValidRescanRequest {
  image: string;
  mediaType: "image/jpeg" | "image/png";
  ocrRows: string[];
  ocrSubtotal?: string;
}

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

export function validateRescanRequest(v: unknown): ValidRescanRequest {
  if (!isObject(v)) return fail("The request body must be a JSON object.");
  if (typeof v.image !== "string" || v.image.length === 0) fail("Missing receipt image.");
  const image = v.image as string;
  if (image.length > LIMITS.imageBase64Length) fail("That image is too large.");
  if (image.length % 4 !== 0 || !BASE64.test(image)) fail("The image must be base64-encoded.");
  if (v.mediaType !== "image/jpeg" && v.mediaType !== "image/png") fail("The image must be a JPEG or PNG.");
  let ocrRows: string[] = [];
  if (v.ocrRows !== undefined) {
    if (!Array.isArray(v.ocrRows)) fail("ocrRows must be a list.");
    ocrRows = (v.ocrRows as unknown[])
      .slice(0, LIMITS.ocrRows)
      .map((r) => (typeof r === "string" ? r.slice(0, LIMITS.ocrRowLength) : ""));
  }
  const ocrSubtotal = v.ocrSubtotal === undefined || v.ocrSubtotal === null ? undefined : money(v.ocrSubtotal, "ocrSubtotal", { allowNegative: true });
  return { image, mediaType: v.mediaType as "image/jpeg" | "image/png", ocrRows, ocrSubtotal };
}
