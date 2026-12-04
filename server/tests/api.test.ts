// auth, limits, validation, error mapping
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import Anthropic from "@anthropic-ai/sdk";
import { POST as agent } from "../api/agent.js";
import { POST as rescan } from "../api/rescan.js";
import { errorResponse } from "../lib/errors.js";
import { rateLimit, resetRateLimits } from "../lib/http.js";
import { ValidationError, validateAgentRequest, validateBill } from "../lib/validate.js";

const SECRET = "test-secret";
const goodBill = () => ({
  items: [{ id: "A1", name: "Burger", price: "12.00", assignees: ["P1"] }],
  people: [{ id: "P1", name: "Rachel" }],
  tax: "1.00",
  tipPercent: "18",
  usesCustomTip: false,
  customTip: "0",
});

const req = (body: unknown, headers: Record<string, string> = { "x-splitsy-secret": SECRET }) =>
  new Request("http://x/api", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body), headers });

beforeEach(() => {
  process.env.SPLITSY_APP_SECRET = SECRET;
  resetRateLimits();
});
afterEach(() => {
  delete process.env.SPLITSY_APP_SECRET;
});

test("regression: refuses every request when no secret is configured", async () => {
  delete process.env.SPLITSY_APP_SECRET;
  const res = await agent(req({ bill: goodBill(), message: "hi" }, {}));
  assert.equal(res.status, 503);
});

test("wrong or missing secret is 401", async () => {
  assert.equal((await agent(req({}, { "x-splitsy-secret": "nope" }))).status, 401);
  assert.equal((await rescan(req({}, {}))).status, 401);
});

test("bad JSON is 400 and oversized bodies are 413", async () => {
  assert.equal((await agent(req("{nope"))).status, 400);
  const huge = req("x".repeat(300 * 1024));
  assert.equal((await agent(huge)).status, 413);
});

test("regression: a malformed price is a 400 with a clear message, not a 500", async () => {
  const bill = goodBill();
  bill.items[0].price = "abc";
  const res = await agent(req({ bill, message: "hi" }));
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /items\[0\]\.price/);
});

test("validation rejects bad nested data", () => {
  const bad = (mutate: (b: ReturnType<typeof goodBill>) => void, pattern: RegExp) => {
    const b = goodBill();
    mutate(b);
    assert.throws(() => validateBill(b), (e: unknown) => e instanceof ValidationError && pattern.test(e.message));
  };
  bad((b) => (b.items[0].assignees = ["ghost"]), /unknown person/);
  bad((b) => b.items.push({ ...b.items[0] }), /Duplicate item id/);
  bad((b) => (b.people[0].name = ""), /people\[0\]\.name/);
  bad((b) => (b.people[0].id = "bad id!"), /invalid characters/);
  bad((b) => (b.tax = "-1.00"), /tax can't be negative/);
  bad((b) => (b.items[0].price = "20000.00"), /too large/);
  bad((b) => (b.tipPercent = "101"), /tipPercent/);
  bad((b) => (b.tipPercent = "18.123"), /tipPercent/);
  bad((b) => ((b as Record<string, unknown>).usesCustomTip = "yes"), /usesCustomTip/);
  bad((b) => (b.items = Array.from({ length: 101 }, (_, i) => ({ id: `I${i}`, name: "x", price: "1", assignees: [] }))), /at most 100 items/);
  bad((b) => (b.items = Array.from({ length: 3 }, (_, i) => ({ id: `I${i}`, name: "x", price: "9000.00", assignees: [] }))), /too large/);
});

test("validation accepts negative discounts and older apps without excludedFromTip", () => {
  const b = goodBill();
  b.items.push({ id: "A2", name: "Coupon", price: "-3.00", assignees: [] });
  const clean = validateBill(b);
  assert.equal(clean.items[1].price, "-3.00");
  assert.equal(clean.items[0].excludedFromTip, false);
});

test("history and names are checked too", () => {
  assert.throws(() => validateAgentRequest({ bill: goodBill(), message: "hi", history: [{ role: "system", text: "x" }] }), /history\[0\]/);
  assert.throws(() => validateAgentRequest({ bill: goodBill(), message: "hi", history: Array(21).fill({ role: "user", text: "x" }) }), /at most 20/);
  assert.throws(() => validateAgentRequest({ bill: goodBill(), message: "x".repeat(1001) }), /message/);
  assert.equal(validateAgentRequest({ bill: goodBill(), message: " hi ", userName: "" }).userName, undefined);
});

test("regression: names are measured like the app measures them, so emoji don't make them too long", () => {
  const named = (name: string) => ({ ...goodBill(), people: [{ id: "B1", name }], items: [] });
  // 40 emoji is 80 UTF-16 units, which used to be rejected even though the app allows 40 characters
  assert.doesNotThrow(() => validateBill(named("🍔".repeat(40))));
  assert.doesNotThrow(() => validateBill(named("👩‍👩‍👧".repeat(40))));
  assert.throws(() => validateBill(named("🍔".repeat(41))), /1-40 characters/);
});

test("rescan rejects non-base64 images and unsupported types", async () => {
  assert.equal((await rescan(req({ image: "not base64!", mediaType: "image/jpeg" }))).status, 400);
  assert.equal((await rescan(req({ image: "aGVsbG8=", mediaType: "image/gif" }))).status, 400);
  assert.equal((await rescan(req({ mediaType: "image/jpeg" }))).status, 400);
});

test("rate limit kicks in per client and says when to retry", () => {
  const from = (ip: string) => new Request("http://x", { headers: { "x-forwarded-for": `${ip}, 10.0.0.1` } });
  for (let i = 0; i < 3; i++) assert.equal(rateLimit(from("1.1.1.1"), "t", 3, 1000), null);
  const limited = rateLimit(from("1.1.1.1"), "t", 3, 1000);
  assert.equal(limited?.status, 429);
  assert.equal(limited?.headers.get("Retry-After"), "60");
  assert.equal(rateLimit(from("2.2.2.2"), "t", 3, 1000), null); // other clients unaffected
  assert.equal(rateLimit(from("1.1.1.1"), "t", 3, 61_001), null); // window slides
});

test("Claude API failures become friendly errors without leaking details", async () => {
  const body = async (r: Response) => (await r.json()).error as string;
  const timeout = errorResponse(new Anthropic.APIConnectionTimeoutError(), "agent");
  assert.equal(timeout.status, 504);
  assert.match(await body(timeout), /took too long/);

  const overloaded = errorResponse(new Anthropic.InternalServerError(529, undefined, "overloaded", new Headers()), "agent");
  assert.equal(overloaded.status, 503);

  const badKey = errorResponse(new Anthropic.AuthenticationError(401, undefined, "invalid x-api-key", new Headers()), "agent");
  assert.equal(badKey.status, 502);
  assert.doesNotMatch(await body(badKey), /x-api-key/);

  const crash = errorResponse(new TypeError("cannot read properties of undefined"), "agent");
  assert.equal(crash.status, 500);
  assert.doesNotMatch(await body(crash), /undefined/);
});

test("rescan checks the phone's subtotal reading too", async () => {
  const res = await rescan(req({ image: "aGVsbG8=", mediaType: "image/jpeg", ocrSubtotal: "12.3.4" }));
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /ocrSubtotal/);
});
