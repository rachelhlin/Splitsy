export const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });

// the app sends this header so random people can't use the endpoint
export function checkSecret(request: Request): Response | null {
  const secret = process.env.SPLITSY_APP_SECRET;
  if (secret && request.headers.get("x-splitsy-secret") !== secret) {
    return json({ error: "Unauthorized" }, 401);
  }
  return null;
}

export async function readJson<T>(request: Request): Promise<T | null> {
  try {
    return (await request.json()) as T;
  } catch {
    return null;
  }
}
