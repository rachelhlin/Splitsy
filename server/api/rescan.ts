import { checkSecret, json, readJson } from "../lib/http.js";
import { type RescanRequest, rescanReceipt } from "../lib/rescan.js";

// POST /api/rescan { image, mediaType, ocrRows? }
// app calls this when OCR doesn't match the printed subtotal
export async function POST(request: Request): Promise<Response> {
  const denied = checkSecret(request);
  if (denied) return denied;

  const body = await readJson<RescanRequest>(request);
  if (!body || typeof body.image !== "string" || body.image.length === 0) {
    return json({ error: "Missing receipt image." }, 400);
  }
  if (body.mediaType !== "image/jpeg" && body.mediaType !== "image/png") {
    return json({ error: "The image must be a JPEG or PNG." }, 400);
  }
  if (body.image.length > 4_000_000) {
    return json({ error: "That image is too large." }, 413);
  }
  if (body.ocrRows !== undefined && !Array.isArray(body.ocrRows)) {
    return json({ error: "ocrRows must be a list." }, 400);
  }

  try {
    return json(await rescanReceipt({ ...body, ocrRows: body.ocrRows?.slice(0, 150) }));
  } catch (error) {
    console.error(error);
    return json({ error: "Couldn't re-read the receipt. Check the items by hand." }, 500);
  }
}
