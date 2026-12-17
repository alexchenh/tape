// Every target site's terms and robots.txt remain the reader's responsibility; adapters must check robots.txt before retrieval.
import type { CrowdVoltObservation } from '../../packages/contracts/src/index.ts';
import type { BrowserCollectionResult } from '../../apps/worker/src/collector/types.ts';

export const ROBOTS_USER_AGENT = 'TapeExample';
export const DEFAULT_FETCH_TIMEOUT_MS = 20_000;

// These collector result shapes mirror event-page.ts while keeping this example typecheck independent of Worker bindings.
export type EventDetails = { title: string; venue: string; city: string | null; startsAtLocal: string; timeZone: string | null };
export type LookupResult =
  | { kind: 'details'; details: EventDetails }
  | { kind: 'blocked' }
  | { kind: 'failed'; reason: 'event_mismatch' | 'layout_unrecognized' | 'browser_error' };

type FailedCollection = Extract<BrowserCollectionResult, { kind: 'failed' }>;
type FailedLookup = Extract<LookupResult, { kind: 'failed' }>;
export type AdapterFailureReason = Extract<FailedCollection['reason'], 'browser_error' | 'page_loading'>;

export interface ParsedTargetPage {
  observation: CrowdVoltObservation;
  details: EventDetails;
}

export class AdapterFailure extends Error {
  readonly reason: AdapterFailureReason;

  constructor(reason: AdapterFailureReason, message: string = reason, options?: ErrorOptions) {
    super(message, options);
    this.reason = reason;
    this.name = 'AdapterFailure';
  }
}

type ResponseReader<T> = (response: Response) => Promise<T>;

/**
 * Fetch one request and consume its response within the same deadline. Keeping the reader inside this helper means
 * downloading a slow response body is bounded too, not only waiting for response headers.
 */
export async function fetchWithTimeout<T>(
  input: string | URL,
  init: RequestInit,
  read: ResponseReader<T>,
  timeoutMs = DEFAULT_FETCH_TIMEOUT_MS
): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(input, { ...init, signal: controller.signal });
    return await read(response);
  } catch (error) {
    if (controller.signal.aborted || isAbortError(error)) throw new AdapterFailure('page_loading', 'The request timed out.', { cause: error });
    if (error instanceof AdapterFailure) throw error;
    throw new AdapterFailure('browser_error', 'The request failed.', { cause: error });
  } finally {
    clearTimeout(timeout);
  }
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError');
}

export function failureForHttpStatus(status: number): AdapterFailure {
  const reason: AdapterFailureReason = status === 408 || status === 429 || status >= 500 ? 'page_loading' : 'browser_error';
  return new AdapterFailure(reason, `The provider returned HTTP ${status}.`);
}

export function requireSuccessfulResponse(response: Response): void {
  if (!response.ok) throw failureForHttpStatus(response.status);
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

interface RobotsRule {
  allow: boolean;
  path: string;
}

interface RobotsGroup {
  agents: string[];
  rules: RobotsRule[];
}

function parseRobots(text: string): RobotsGroup[] | null {
  if (text.length > 1_000_000) return null;

  const groups: RobotsGroup[] = [];
  let group: RobotsGroup | null = null;
  let hasRules = false;

  for (const rawLine of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = rawLine.split('#', 1)[0]?.trim() ?? '';
    if (!line) continue;

    const separator = line.indexOf(':');
    if (separator < 1) return null;

    const directive = line.slice(0, separator).trim().toLowerCase();
    const value = line.slice(separator + 1).trim();

    if (directive === 'user-agent') {
      if (!value || /\s/.test(value)) return null;
      if (!group || hasRules) {
        group = { agents: [], rules: [] };
        groups.push(group);
        hasRules = false;
      }
      group.agents.push(value.toLowerCase());
      continue;
    }

    if (directive === 'allow' || directive === 'disallow') {
      if (!group) return null;
      hasRules = true;
      if (value) group.rules.push({ allow: directive === 'allow', path: value });
    }
  }

  return groups;
}

function ruleMatches(path: string, pattern: string): boolean {
  let expression = '^';
  for (let index = 0; index < pattern.length; index += 1) {
    const character = pattern[index] ?? '';
    if (character === '*') expression += '.*';
    else if (character === '$' && index === pattern.length - 1) expression += '$';
    else expression += character.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(expression).test(path);
}

/** Parse standard user-agent groups and apply the longest matching path rule; Allow wins an equal-length tie. */
export function robotsAllowsFromText(text: string, targetUrl: string, userAgent = ROBOTS_USER_AGENT): boolean {
  try {
    const target = new URL(targetUrl);
    if (target.protocol !== 'http:' && target.protocol !== 'https:') return false;

    const groups = parseRobots(text);
    if (!groups) return false;

    const normalizedAgent = userAgent.toLowerCase();
    const matchingGroups = groups.flatMap((candidate) => {
      const matchingAgents = candidate.agents.filter((agent) => agent === '*' || normalizedAgent.includes(agent));
      if (matchingAgents.length === 0) return [];
      return [{ candidate, specificity: Math.max(...matchingAgents.map((agent) => agent === '*' ? 0 : agent.length)) }];
    });
    const bestSpecificity = Math.max(-1, ...matchingGroups.map((match) => match.specificity));
    const applicableRules = matchingGroups
      .filter((match) => match.specificity === bestSpecificity)
      .flatMap((match) => match.candidate.rules)
      .filter((rule) => ruleMatches(`${target.pathname}${target.search}`, rule.path))
      .sort((left, right) => right.path.replaceAll('*', '').replace(/\$$/, '').length - left.path.replaceAll('*', '').replace(/\$$/, '').length || Number(right.allow) - Number(left.allow));

    return applicableRules[0]?.allow ?? true;
  } catch {
    return false;
  }
}

/** Fetch origin/robots.txt as TapeExample, then fail closed for non-2xx, network, timeout, or parse errors. */
export async function robotsAllows(targetUrl: string, timeoutMs = DEFAULT_FETCH_TIMEOUT_MS): Promise<boolean> {
  try {
    const target = new URL(targetUrl);
    if (target.protocol !== 'http:' && target.protocol !== 'https:') return false;

    const robotsUrl = new URL('/robots.txt', target);
    return await fetchWithTimeout(
      robotsUrl,
      { method: 'GET', headers: { 'User-Agent': ROBOTS_USER_AGENT } },
      async (response) => {
        if (!response.ok) return false;
        return robotsAllowsFromText(await response.text(), target.href);
      },
      timeoutMs
    );
  } catch {
    return false;
  }
}

export function failedCollection(error: unknown): FailedCollection {
  return { kind: 'failed', reason: failureReason(error) };
}

export function failedLookup(error: unknown): FailedLookup {
  const reason = failureReason(error);
  return { kind: 'failed', reason: reason === 'page_loading' ? 'browser_error' : reason };
}

function failureReason(error: unknown): AdapterFailureReason {
  if (error instanceof AdapterFailure) return error.reason;
  if (isAbortError(error)) return 'page_loading';
  return 'browser_error';
}
