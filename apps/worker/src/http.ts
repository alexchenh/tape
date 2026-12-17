export function json(value: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(value), {
    ...init,
    headers: { 'content-type': 'application/json; charset=utf-8', ...(init.headers || {}) }
  });
}

export function errorResponse(status: number, code: string, extra: Record<string, unknown> = {}) {
  return json({ error: code, ...extra }, { status });
}

/** Reads a JSON body of at most `limit` characters. Throws 'payload_too_large' past the limit, and the JSON parser's error for bad JSON. */
export async function parseBody(request: Request, limit = 32 * 1024) {
  const contentLength = Number(request.headers.get('content-length') || 0);
  if (contentLength > limit) throw new Error('payload_too_large');
  const text = await request.text();
  if (text.length > limit) throw new Error('payload_too_large');
  return JSON.parse(text) as unknown;
}
