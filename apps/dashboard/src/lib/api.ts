import { QueryClient } from '@tanstack/react-query';

export async function getJson<T>(path: string): Promise<T> {
  const response = await fetch(path);
  if (!response.ok) throw new Error('API request failed (' + response.status + ')');
  return response.json() as Promise<T>;
}

/** Fetch and cache settings for the whole dashboard. Failures show as they happen, so no automatic retry; a data load never refetches on focus. */
export const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });
