import { createHash, timingSafeEqual } from "node:crypto";

export const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers },
  });

const digest = (s: string) => createHash("sha256").update(s).digest();

// Refuses everything if SPLITSY_APP_SECRET isn't set. The secret ships in the app,
// so this only keeps casual abuse out (see Security in the README).
export function checkSecret(request: Request): Response | null {
  const secret = process.env.SPLITSY_APP_SECRET;
  if (!secret) {
    console.error("SPLITSY_APP_SECRET is not set; refusing request");
    return json({ error: "The server isn't configured yet." }, 503);
  }
  const sent = request.headers.get("x-splitsy-secret") ?? "";
  // constant-time compare
  if (!timingSafeEqual(digest(sent), digest(secret))) {
    return json({ error: "Unauthorized" }, 401);
  }
  return null;
}

// content-length can lie, so check the real size too
export async function readJson(request: Request, maxBytes: number): Promise<{ body: unknown } | { error: Response }> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > maxBytes) return { error: json({ error: "That request is too large." }, 413) };
  let text: string;
  try {
    text = await request.text();
  } catch {
    return { error: json({ error: "Couldn't read the request." }, 400) };
  }
  if (Buffer.byteLength(text) > maxBytes) return { error: json({ error: "That request is too large." }, 413) };
  try {
    return { body: JSON.parse(text) };
  } catch {
    return { error: json({ error: "The request body must be JSON." }, 400) };
  }
}

// In-memory and per instance, resets on cold starts. Good enough to stop one client
// spamming; the real spend cap is the limit in the Anthropic Console.
const windows = new Map<string, number[]>();

export function rateLimit(request: Request, bucket: string, perMinute: number, now = Date.now()): Response | null {
  const ip = (request.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || request.headers.get("x-real-ip") || "unknown";
  const key = `${bucket}:${ip}`;
  const recent = (windows.get(key) ?? []).filter((t) => now - t < 60_000);
  if (recent.length >= perMinute) {
    const retry = Math.ceil((60_000 - (now - recent[0])) / 1000);
    windows.set(key, recent);
    return json({ error: "Too many requests. Wait a minute and try again." }, 429, { "Retry-After": String(retry) });
  }
  recent.push(now);
  windows.set(key, recent);
  if (windows.size > 5000) {
    // cleanup
    for (const [k, times] of windows) if (times.every((t) => now - t >= 60_000)) windows.delete(k);
  }
  return null;
}

export function resetRateLimits() {
  windows.clear();
}
