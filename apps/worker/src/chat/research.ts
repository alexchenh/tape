/** Web research through Exa. With `asOf`, Exa answers only from page versions it had stored by that date (Exa Snapshot). */

export type ResearchResult =
  | { asOf: string | null; results: Array<{ title: string; url: string; published: string | null; highlights: string[] }> }
  | { error: string; message: string };

export type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

const failure = (error: string, message: string): ResearchResult => ({ error, message });

export async function research(apiKey: string | undefined, input: { query: string; asOf?: string; results?: number }, fetcher: Fetcher = fetch): Promise<ResearchResult> {
  if (!apiKey) return failure('research_not_configured', 'Web research is not set up. The owner has to add the EXA_API_KEY secret.');
  const contents = { highlights: true, ...(input.asOf ? { snapshotAsOf: input.asOf } : {}) };
  let response: Response;
  try {
    response = await fetcher('https://api.exa.ai/search', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': apiKey },
      body: JSON.stringify({ query: input.query, type: 'auto', numResults: input.results ?? 5, contents }),
      signal: AbortSignal.timeout(20_000)
    });
  } catch {
    return failure('research_unavailable', 'The research service did not answer. Try again shortly.');
  }
  const body = await response.json().catch(() => null) as { tag?: unknown; results?: Array<Record<string, unknown>> } | null;
  if (!response.ok || !body?.results) {
    const tag = typeof body?.tag === 'string' ? body.tag : '';
    if (tag.startsWith('SNAPSHOT_')) return failure('snapshot_not_available', `The Exa plan refused the as-of date (${tag}). Search again without it, and say the results are current, not historical.`);
    return failure('research_failed', `The research service refused the search (status ${response.status}).`);
  }
  return {
    asOf: input.asOf ?? null,
    results: body.results.filter((row) => /^https?:\/\//i.test(String(row.url))).map((row) => ({
      title: String(row.title ?? row.url).slice(0, 200),
      url: String(row.url),
      published: typeof row.publishedDate === 'string' ? row.publishedDate : null,
      highlights: Array.isArray(row.highlights) ? row.highlights.slice(0, 3).map((text) => String(text).slice(0, 700)) : []
    }))
  };
}
