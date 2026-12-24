export const SCHEMA_VERSION = 1 as const;

/** The admin's read-only view of the database (GET /api/admin/data). */
export const DATA_PAGE_SIZE = 50;
export const DATA_PAGE_MAX = 200;
/** What a credential reads as. */
export const HIDDEN_VALUE = '[hidden]';
export type DataTable = { name: string; rows: number };
export type DataColumn = { name: string; type: string; primaryKey: boolean; hidden: boolean; searchable: boolean };
export type DataRow = Record<string, string | number | null>;
export type DataPage = { table: string; columns: DataColumn[]; rows: DataRow[]; total: number; offset: number; limit: number; sort: string | null; direction: 'asc' | 'desc' };

export type Side = 'ask' | 'bid';
export type SideState = 'complete' | 'empty' | 'incomplete' | 'blocked';
export type RowStatus = 'available' | 'in_cart' | 'unknown';
export type SideTermination =
  | 'sentinel_reached'
  | 'no_more_rows'
  | 'explicit_empty'
  | 'challenge_detected'
  | 'unknown';

export interface EventConfig {
  id: string;
  canonicalUrl: string;
  title: string;
  venue: string;
  startsAt: string;
  timeZone: string;
  collectionCutoffAt: string;
  metadataSource: string;
  active: boolean;
  paused?: boolean;
  /** The fastest cadence anyone tracking the event chose for each tier, in minutes, or null for the default. Tiers run from the farthest out to the final day. */
  cadenceOverrides?: (number | null)[];
}

export interface CrowdVoltRow {
  side: Side;
  rank: number;
  ticketType: string;
  priceCents: number | null;
  quantityMin: number;
  quantityMax: number;
  status: RowStatus;
}

export interface SideTraversal {
  state: SideState;
  rowsSeen: number;
  scrollPasses: number;
  termination: SideTermination;
}

export interface CrowdVoltObservation {
  observationId: string;
  schemaVersion: typeof SCHEMA_VERSION;
  runId: string;
  observedAt: string;
  collectedStartedAt: string;
  collectedEndedAt: string;
  collectorVersion: string;
  manifestVersion: string;
  event: {
    id: string;
    canonicalUrl: string;
    title: string;
    venue: string;
    startsAt: string;
    timeZone: string;
  };
  currency: 'USD';
  priceBasis: 'as_displayed_per_ticket';
  headline: {
    buyPriceCents: number | null;
    sellPriceCents: number | null;
    metadataFloorCents: number | null;
  };
  rows: CrowdVoltRow[];
  traversal: {
    ask: SideTraversal;
    bid: SideTraversal;
  };
}

export interface ValidationError {
  path: string;
  code: string;
  message: string;
}

export interface ValidationResult {
  accepted: boolean;
  status: 'complete' | 'partial' | 'quarantined';
  observation?: CrowdVoltObservation;
  errors: ValidationError[];
  summary: {
    askRows: number;
    bidRows: number;
    eligibleAskRows: number;
    eligibleBidRows: number;
    askState: SideState | null;
    bidState: SideState | null;
  };
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
const UUID_LIKE = /^[A-Za-z0-9._:-]{8,180}$/;
const PROHIBITED_KEY = /(identity|name|cookie|html|screenshot|profile|proxy|session|auth|token|credential|buyer|seller|seller_id|buyer_id)/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasOnlyKeys(record: Record<string, unknown>, keys: string[], path: string, errors: ValidationError[]) {
  for (const key of Object.keys(record)) {
    if (!keys.includes(key) || PROHIBITED_KEY.test(key)) {
      errors.push({ path: path + '.' + key, code: 'unknown_field', message: 'Field is not permitted.' });
    }
  }
}

function requiredKeys(record: Record<string, unknown>, keys: string[], path: string, errors: ValidationError[]) {
  for (const key of keys) {
    if (!(key in record)) {
      errors.push({ path: path + '.' + key, code: 'missing_field', message: 'Required field is missing.' });
    }
  }
}

function stringField(value: unknown, path: string, errors: ValidationError[], max = 300): value is string {
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > max) {
    errors.push({ path, code: 'invalid_string', message: 'Expected a non-empty bounded string.' });
    return false;
  }
  return true;
}

function isoField(value: unknown, path: string, errors: ValidationError[]): value is string {
  if (!stringField(value, path, errors, 40) || !ISO_DATE.test(value) || Number.isNaN(Date.parse(value))) {
    errors.push({ path, code: 'invalid_timestamp', message: 'Expected an ISO-8601 timestamp with an offset.' });
    return false;
  }
  return true;
}

function integerField(value: unknown, path: string, errors: ValidationError[], min = 0, max = 100000000): value is number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    errors.push({ path, code: 'invalid_integer', message: 'Expected a bounded integer.' });
    return false;
  }
  return true;
}

function nullablePrice(value: unknown, path: string, errors: ValidationError[]): value is number | null {
  if (value !== null && !integerField(value, path, errors, 0, 100000000)) {
    return false;
  }
  return true;
}

function checkSideTraversal(value: unknown, path: string, errors: ValidationError[]): value is SideTraversal {
  const allowed = ['state', 'rowsSeen', 'scrollPasses', 'termination'];
  if (!isRecord(value)) {
    errors.push({ path, code: 'invalid_object', message: 'Expected traversal object.' });
    return false;
  }
  hasOnlyKeys(value, allowed, path, errors);
  requiredKeys(value, allowed, path, errors);
  if (!['complete', 'empty', 'incomplete', 'blocked'].includes(String(value.state))) {
    errors.push({ path: path + '.state', code: 'invalid_state', message: 'Invalid side state.' });
  }
  integerField(value.rowsSeen, path + '.rowsSeen', errors, 0, 100000);
  integerField(value.scrollPasses, path + '.scrollPasses', errors, 0, 100000);
  if (!['sentinel_reached', 'no_more_rows', 'explicit_empty', 'challenge_detected', 'unknown'].includes(String(value.termination))) {
    errors.push({ path: path + '.termination', code: 'invalid_termination', message: 'Invalid traversal termination.' });
  }
  return true;
}

function checkRow(value: unknown, index: number, errors: ValidationError[]): value is CrowdVoltRow {
  const path = '.rows[' + index + ']';
  const allowed = ['side', 'rank', 'ticketType', 'priceCents', 'quantityMin', 'quantityMax', 'status'];
  if (!isRecord(value)) {
    errors.push({ path, code: 'invalid_object', message: 'Expected quote row object.' });
    return false;
  }
  hasOnlyKeys(value, allowed, path, errors);
  requiredKeys(value, allowed, path, errors);
  if (value.side !== 'ask' && value.side !== 'bid') {
    errors.push({ path: path + '.side', code: 'invalid_side', message: 'Side must be ask or bid.' });
  }
  integerField(value.rank, path + '.rank', errors, 1, 1000000);
  stringField(value.ticketType, path + '.ticketType', errors, 120);
  nullablePrice(value.priceCents, path + '.priceCents', errors);
  integerField(value.quantityMin, path + '.quantityMin', errors, 1, 100000);
  integerField(value.quantityMax, path + '.quantityMax', errors, 1, 100000);
  if (typeof value.quantityMin === 'number' && typeof value.quantityMax === 'number' && value.quantityMin > value.quantityMax) {
    errors.push({ path, code: 'invalid_quantity_range', message: 'Minimum quantity exceeds maximum quantity.' });
  }
  if (!['available', 'in_cart', 'unknown'].includes(String(value.status))) {
    errors.push({ path: path + '.status', code: 'invalid_status', message: 'Invalid row status.' });
  }
  return true;
}

function checkOrdering(rows: CrowdVoltRow[], side: Side, errors: ValidationError[]) {
  const byType = new Map<string, CrowdVoltRow[]>();
  for (const row of rows) {
    if (row.side !== side || row.priceCents === null || row.status === 'unknown') continue;
    const existing = byType.get(row.ticketType) || [];
    existing.push(row);
    byType.set(row.ticketType, existing);
  }
  for (const [ticketType, typeRows] of byType) {
    for (let i = 1; i < typeRows.length; i += 1) {
      const previous = typeRows[i - 1].priceCents as number;
      const current = typeRows[i].priceCents as number;
      const outOfOrder = side === 'ask' ? current < previous : current > previous;
      if (outOfOrder) {
        errors.push({
          path: '.rows',
          code: 'price_order',
          message: side + ' prices are not ordered for ticket type ' + ticketType + '.'
        });
        break;
      }
    }
  }
}

function checkHeadline(observation: CrowdVoltObservation, side: Side, errors: ValidationError[]) {
  const headline = side === 'ask' ? observation.headline.sellPriceCents : observation.headline.buyPriceCents;
  if (headline === null) return;
  const eligible = observation.rows.filter((row) => row.side === side && row.priceCents !== null && row.status === 'available');
  const types = new Set(eligible.map((row) => row.ticketType));
  if (types.size !== 1 || eligible.length === 0) return;
  const prices = eligible.map((row) => row.priceCents as number);
  const top = side === 'ask' ? Math.min(...prices) : Math.max(...prices);
  const threshold = Math.max(500, Math.round(headline * 0.05));
  if (Math.abs(top - headline) > threshold) {
    errors.push({
      path: '.headline',
      code: 'headline_conflict',
      message: 'Headline ' + side + ' conflicts with the comparable top-of-book quote.'
    });
  }
}

function sanitize(input: Record<string, unknown>): CrowdVoltObservation {
  const event = (isRecord(input.event) ? input.event : {}) as Record<string, unknown>;
  const headline = (isRecord(input.headline) ? input.headline : {}) as Record<string, unknown>;
  const traversal = (isRecord(input.traversal) ? input.traversal : {}) as Record<string, unknown>;
  const side = (value: unknown): SideTraversal => {
    if (!isRecord(value)) {
      return { state: 'blocked', rowsSeen: 0, scrollPasses: 0, termination: 'unknown' };
    }
    return {
      state: value.state as SideState,
      rowsSeen: typeof value.rowsSeen === 'number' ? value.rowsSeen : 0,
      scrollPasses: typeof value.scrollPasses === 'number' ? value.scrollPasses : 0,
      termination: value.termination as SideTermination
    };
  };
  return {
    observationId: String(input.observationId),
    schemaVersion: SCHEMA_VERSION,
    runId: String(input.runId),
    observedAt: String(input.observedAt),
    collectedStartedAt: String(input.collectedStartedAt),
    collectedEndedAt: String(input.collectedEndedAt),
    collectorVersion: String(input.collectorVersion),
    manifestVersion: String(input.manifestVersion),
    event: {
      id: String(event.id),
      canonicalUrl: String(event.canonicalUrl),
      title: String(event.title),
      venue: String(event.venue),
      startsAt: String(event.startsAt),
      timeZone: String(event.timeZone)
    },
    currency: 'USD',
    priceBasis: 'as_displayed_per_ticket',
    headline: {
      buyPriceCents: typeof headline.buyPriceCents === 'number' || headline.buyPriceCents === null ? headline.buyPriceCents : null,
      sellPriceCents: typeof headline.sellPriceCents === 'number' || headline.sellPriceCents === null ? headline.sellPriceCents : null,
      metadataFloorCents: typeof headline.metadataFloorCents === 'number' || headline.metadataFloorCents === null ? headline.metadataFloorCents : null
    },
    rows: (Array.isArray(input.rows) ? input.rows : []).map((row) => {
      const value = row as Record<string, unknown>;
      return {
        side: value.side as Side,
        rank: value.rank as number,
        ticketType: value.ticketType as string,
        priceCents: value.priceCents as number | null,
        quantityMin: value.quantityMin as number,
        quantityMax: value.quantityMax as number,
        status: value.status as RowStatus
      };
    }),
    traversal: {
      ask: side(traversal.ask),
      bid: side(traversal.bid)
    }
  };
}

export function validateObservation(input: unknown, expectedEvent?: EventConfig, baselineRows?: number): ValidationResult {
  const errors: ValidationError[] = [];
  const summary = {
    askRows: 0,
    bidRows: 0,
    eligibleAskRows: 0,
    eligibleBidRows: 0,
    askState: null as SideState | null,
    bidState: null as SideState | null
  };
  if (!isRecord(input)) {
    return { accepted: false, status: 'quarantined', errors: [{ path: '$', code: 'invalid_object', message: 'Observation must be an object.' }], summary };
  }
  const topAllowed = [
    'observationId', 'schemaVersion', 'runId', 'observedAt', 'collectedStartedAt',
    'collectedEndedAt', 'collectorVersion', 'manifestVersion', 'event', 'currency',
    'priceBasis', 'headline', 'rows', 'traversal'
  ];
  hasOnlyKeys(input, topAllowed, '$', errors);
  requiredKeys(input, topAllowed, '$', errors);
  stringField(input.observationId, '.observationId', errors, 180);
  if (typeof input.observationId === 'string' && !UUID_LIKE.test(input.observationId)) {
    errors.push({ path: '.observationId', code: 'invalid_id', message: 'Observation ID has an invalid shape.' });
  }
  stringField(input.runId, '.runId', errors, 180);
  isoField(input.observedAt, '.observedAt', errors);
  isoField(input.collectedStartedAt, '.collectedStartedAt', errors);
  isoField(input.collectedEndedAt, '.collectedEndedAt', errors);
  stringField(input.collectorVersion, '.collectorVersion', errors, 80);
  stringField(input.manifestVersion, '.manifestVersion', errors, 80);
  if (input.schemaVersion !== SCHEMA_VERSION) errors.push({ path: '.schemaVersion', code: 'schema_version', message: 'Unsupported schema version.' });
  if (input.currency !== 'USD') errors.push({ path: '.currency', code: 'currency', message: 'Only USD is supported in the pilot.' });
  if (input.priceBasis !== 'as_displayed_per_ticket') errors.push({ path: '.priceBasis', code: 'price_basis', message: 'Unexpected price basis.' });

  const eventAllowed = ['id', 'canonicalUrl', 'title', 'venue', 'startsAt', 'timeZone'];
  if (!isRecord(input.event)) {
    errors.push({ path: '.event', code: 'invalid_object', message: 'Event is required.' });
  } else {
    hasOnlyKeys(input.event, eventAllowed, '.event', errors);
    requiredKeys(input.event, eventAllowed, '.event', errors);
    stringField(input.event.id, '.event.id', errors, 180);
    stringField(input.event.canonicalUrl, '.event.canonicalUrl', errors, 500);
    stringField(input.event.title, '.event.title', errors, 180);
    stringField(input.event.venue, '.event.venue', errors, 180);
    isoField(input.event.startsAt, '.event.startsAt', errors);
    stringField(input.event.timeZone, '.event.timeZone', errors, 80);
    if (typeof input.event.canonicalUrl === 'string') {
      try {
        const url = new URL(input.event.canonicalUrl);
        if (url.origin !== 'https://www.crowdvolt.com' || url.pathname.startsWith('/api/')) {
          errors.push({ path: '.event.canonicalUrl', code: 'origin', message: 'Event URL is outside the approved CrowdVolt origin.' });
        }
      } catch {
        errors.push({ path: '.event.canonicalUrl', code: 'url', message: 'Event URL is invalid.' });
      }
    }
    if (expectedEvent) {
      if (
        input.event.id !== expectedEvent.id
        || input.event.canonicalUrl !== expectedEvent.canonicalUrl
        || input.event.title !== expectedEvent.title
        || input.event.venue !== expectedEvent.venue
        || input.event.startsAt !== expectedEvent.startsAt
        || input.event.timeZone !== expectedEvent.timeZone
      ) {
        errors.push({ path: '.event', code: 'event_identity', message: 'Observation does not match the configured event.' });
      }
    }
  }

  const headlineAllowed = ['buyPriceCents', 'sellPriceCents', 'metadataFloorCents'];
  if (!isRecord(input.headline)) {
    errors.push({ path: '.headline', code: 'invalid_object', message: 'Headline is required.' });
  } else {
    hasOnlyKeys(input.headline, headlineAllowed, '.headline', errors);
    requiredKeys(input.headline, headlineAllowed, '.headline', errors);
    nullablePrice(input.headline.buyPriceCents, '.headline.buyPriceCents', errors);
    nullablePrice(input.headline.sellPriceCents, '.headline.sellPriceCents', errors);
    nullablePrice(input.headline.metadataFloorCents, '.headline.metadataFloorCents', errors);
  }

  if (!Array.isArray(input.rows)) {
    errors.push({ path: '.rows', code: 'invalid_array', message: 'Rows must be an array.' });
  } else {
    if (input.rows.length > 100000) errors.push({ path: '.rows', code: 'row_limit', message: 'Too many rows.' });
    input.rows.forEach((row, index) => checkRow(row, index, errors));
  }

  if (!isRecord(input.traversal)) {
    errors.push({ path: '.traversal', code: 'invalid_object', message: 'Traversal is required.' });
  } else {
    hasOnlyKeys(input.traversal, ['ask', 'bid'], '.traversal', errors);
    requiredKeys(input.traversal, ['ask', 'bid'], '.traversal', errors);
    checkSideTraversal(input.traversal.ask, '.traversal.ask', errors);
    checkSideTraversal(input.traversal.bid, '.traversal.bid', errors);
  }

  const observation = sanitize(input);
  summary.askRows = observation.rows.filter((row) => row.side === 'ask').length;
  summary.bidRows = observation.rows.filter((row) => row.side === 'bid').length;
  summary.eligibleAskRows = observation.rows.filter((row) => row.side === 'ask' && row.priceCents !== null && row.status === 'available').length;
  summary.eligibleBidRows = observation.rows.filter((row) => row.side === 'bid' && row.priceCents !== null && row.status === 'available').length;
  summary.askState = observation.traversal.ask?.state || null;
  summary.bidState = observation.traversal.bid?.state || null;

  if (observation.traversal.ask && observation.traversal.ask.rowsSeen !== summary.askRows) {
    errors.push({ path: '.traversal.ask.rowsSeen', code: 'row_count', message: 'Ask traversal count does not match rows.' });
  }
  if (observation.traversal.bid && observation.traversal.bid.rowsSeen !== summary.bidRows) {
    errors.push({ path: '.traversal.bid.rowsSeen', code: 'row_count', message: 'Bid traversal count does not match rows.' });
  }
  for (const side of ['ask', 'bid'] as Side[]) {
    const traversal = observation.traversal[side];
    const sideRows = observation.rows.filter((row) => row.side === side);
    if (traversal.state === 'empty' && (sideRows.length !== 0 || traversal.termination !== 'explicit_empty')) {
      errors.push({ path: '.traversal.' + side, code: 'empty_state', message: 'Empty state requires explicit empty termination and no rows.' });
    }
    if (traversal.state === 'complete' && !['sentinel_reached', 'no_more_rows', 'explicit_empty'].includes(traversal.termination)) {
      errors.push({ path: '.traversal.' + side, code: 'completion_evidence', message: 'Complete side lacks a valid termination signal.' });
    }
    if (traversal.state === 'blocked' || traversal.termination === 'challenge_detected') {
      errors.push({ path: '.traversal.' + side, code: 'challenge', message: 'Challenge or blocked state cannot be accepted.' });
    }
  }
  const ranks = new Set<string>();
  for (const row of observation.rows) {
    const key = row.side + ':' + row.rank;
    if (ranks.has(key)) errors.push({ path: '.rows', code: 'duplicate_rank', message: 'Duplicate rank on one side.' });
    ranks.add(key);
  }
  checkOrdering(observation.rows, 'ask', errors);
  checkOrdering(observation.rows, 'bid', errors);
  checkHeadline(observation, 'ask', errors);
  checkHeadline(observation, 'bid', errors);
  if (
    typeof baselineRows === 'number'
    && baselineRows > 0
    && summary.eligibleAskRows + summary.eligibleBidRows < baselineRows * 0.2
    && observation.traversal.ask.state !== 'empty'
    && observation.traversal.bid.state !== 'empty'
    && observation.traversal.ask.state !== 'incomplete'
    && observation.traversal.bid.state !== 'incomplete'
  ) {
    errors.push({ path: '.rows', code: 'row_drop', message: 'Visible priced row count fell by more than 80% without an explicit empty or partial state.' });
  }

  if (errors.length > 0) {
    return { accepted: false, status: 'quarantined', errors, summary };
  }
  const partial = observation.traversal.ask.state === 'incomplete' || observation.traversal.bid.state === 'incomplete';
  return { accepted: true, status: partial ? 'partial' : 'complete', observation, errors: [], summary };
}

export function eligibleRows(observation: CrowdVoltObservation, side?: Side): CrowdVoltRow[] {
  return observation.rows.filter((row) => {
    if (side && row.side !== side) return false;
    return row.status === 'available' && row.priceCents !== null;
  });
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** Where each tier after the first begins, counted back from the start. Cadences live in `TIER_OPTIONS`. */
const AUTO_TIERS = [
  { beforeStartMs: 30 * DAY_MS },
  { beforeStartMs: 14 * DAY_MS },
  { beforeStartMs: 4 * DAY_MS },
  { beforeStartMs: DAY_MS },
  { beforeStartMs: 0 }
] as const;
export const DAILY_MINUTES = 1440;
export const DAILY_HOUR = 9;

/**
 * What a person may pick at each tier: from the tier's default (the slowest) up to the frequency of the next default tier, and for the
 * final day down to every 15 minutes. The first entry of each list is the default. A choice only ever makes collection faster.
 */
export const TIER_OPTIONS: readonly (readonly number[])[] = [
  [7 * 1440, 2 * 1440, 1440],
  [1440, 720, 480],
  [480, 360, 240],
  [240, 180, 120],
  [120, 60],
  [60, 30, 15]
];
export const TIER_COUNT = TIER_OPTIONS.length;

/** True for a list of one entry per tier, each null (use the default) or one of that tier's options. */
export function validCadenceChoice(value: unknown): value is (number | null)[] {
  return Array.isArray(value) && value.length === TIER_COUNT && value.every((entry, tier) => entry === null || (typeof entry === 'number' && TIER_OPTIONS[tier].includes(entry)));
}

/** The cadence for one tier: the default, or the fastest valid override. Anything not on the tier's list is ignored. */
function effectiveMinutes(event: EventConfig, tier: number): number {
  const choice = event.cadenceOverrides?.[tier];
  return typeof choice === 'number' && TIER_OPTIONS[tier].includes(choice) ? Math.min(choice, TIER_OPTIONS[tier][0]) : TIER_OPTIONS[tier][0];
}

export interface CadenceTier {
  /** What collection actually uses for this event: the fastest anyone chose. */
  minutes: number;
  defaultMinutes: number;
  options: readonly number[];
  from: string | null;
  until: string;
}

/** 9 AM in the event's time zone on the local calendar day of `instant`, shifted by `dayOffset` days. */
function localNineAm(instant: number, timeZone: string, dayOffset = 0): number {
  const local = new Date(instant + zoneOffsetMs(instant, timeZone));
  const guess = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + dayOffset, DAILY_HOUR);
  let result = guess - zoneOffsetMs(guess, timeZone);
  result = guess - zoneOffsetMs(result, timeZone);
  return result;
}

/** Tier boundaries, snapped to 9 AM in the event's time zone so every schedule lines up with the 9 AM daily run. */
function tierEdges(event: EventConfig): number[] {
  const start = Date.parse(event.startsAt);
  return AUTO_TIERS.map((tier) => localNineAm(start - tier.beforeStartMs, event.timeZone));
}

export function autoCadenceTiers(event: EventConfig): CadenceTier[] {
  const edges = [null, ...tierEdges(event), Date.parse(event.collectionCutoffAt)];
  return TIER_OPTIONS.map((options, index) => ({
    minutes: effectiveMinutes(event, index),
    defaultMinutes: options[0],
    options,
    from: edges[index] === null ? null : new Date(edges[index] as number).toISOString(),
    until: new Date(edges[index + 1] as number).toISOString()
  }));
}

export function cadenceMinutes(event: EventConfig, now = new Date()): number | null {
  const cutoff = Date.parse(event.collectionCutoffAt);
  if (!event.active || Number.isNaN(cutoff) || now.getTime() >= cutoff) return null;
  const tier = tierEdges(event).findIndex((edge) => now.getTime() < edge);
  return effectiveMinutes(event, tier === -1 ? TIER_COUNT - 1 : tier);
}

export function zoneOffsetMs(instant: number, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit'
  }).formatToParts(new Date(instant));
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return asUtc - Math.floor(instant / 1000) * 1000;
}

function nextDailyAt(afterMs: number, timeZone: string): number {
  for (let day = 0; day < 3; day += 1) {
    const instant = localNineAm(afterMs, timeZone, day);
    if (instant > afterMs) return instant;
  }
  return afterMs + DAY_MS;
}

/** The next slot after `baseMs` on the grid 9 AM + k * minutes (local), never later than the next 9 AM. */
function nextAlignedSlot(baseMs: number, minutes: number, timeZone: string): number {
  const step = minutes * 60 * 1000;
  const anchor = localNineAm(baseMs, timeZone, localNineAm(baseMs, timeZone) > baseMs ? -1 : 0);
  const slot = anchor + (Math.floor((baseMs - anchor) / step) + 1) * step;
  return Math.min(slot, nextDailyAt(baseMs, timeZone));
}

export function dueAfter(event: EventConfig, baseMs: number, minutes: number): string {
  let due = minutes >= DAILY_MINUTES ? nextDailyAt(baseMs + (minutes - DAILY_MINUTES) * 60 * 1000, event.timeZone) : nextAlignedSlot(baseMs, minutes, event.timeZone);
  const nextTier = tierEdges(event).find((edge) => edge > baseMs);
  if (nextTier !== undefined && nextTier < due) due = nextTier;
  return new Date(due).toISOString();
}

export function nextDueAt(event: EventConfig, lastObservedAt: string | null, now = new Date()): string | null {
  const minutes = cadenceMinutes(event, now);
  if (minutes === null) return null;
  const base = lastObservedAt ? Math.max(Date.parse(lastObservedAt), now.getTime()) : now.getTime();
  return dueAfter(event, base, minutes);
}
