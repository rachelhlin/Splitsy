import { errorResponse } from "../lib/errors.js";
import { checkSecret, json, rateLimit, readJson } from "../lib/http.js";
import { rescanReceipt } from "../lib/rescan.js";
import { validateRescanRequest } from "../lib/validate.js";

// POST /api/rescan { image, mediaType, ocrRows?, ocrSubtotal? }
// called when OCR doesn't match the printed subtotal
export async function POST(request: Request): Promise<Response> {
  const denied = checkSecret(request) ?? rateLimit(request, "rescan", 6);
  if (denied) return denied;

  const read = await readJson(request, 4_200_000);
  if ("error" in read) return read.error;

  try {
    return json(await rescanReceipt(validateRescanRequest(read.body)));
  } catch (error) {
    return errorResponse(error, "rescan");
  }
}
