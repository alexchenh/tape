import { z } from 'zod';

/**
 * The agent surface: one registry of tools, each mapped to one Worker API request. The MCP server (`/mcp`) and the
 * `tape` CLI both build their requests from it, so they cannot drift apart. Nothing here talks to the network.
 */

/** Every API token starts with this, so secret scanners and people can recognise a leaked one. */
export const TOKEN_PREFIX = 'tape_';

export type ToolRequest = { method: 'GET' | 'POST' | 'PATCH' | 'DELETE'; path: string; body?: unknown };

export class ArgError extends Error {}

export interface ToolDef<Shape extends z.ZodRawShape = z.ZodRawShape> {
  name: string;
  /** A short plain label for tools lists (MCP `title`), since a client may show only the name and this before it loads the schema. */
  title: string;
  description: string;
  /** The tool's arguments as a zod shape. The MCP server registers it as the tool's input schema and the CLI validates with it, so there is one definition. */
  input: Shape;
  /** Builds the Worker API request for arguments that already passed `input`. */
  request(args: z.infer<z.ZodObject<Shape>>): ToolRequest;
}
// A registry holds tools of different shapes, so each is stored with its arguments widened.
type AnyTool = ToolDef<z.ZodRawShape> & { request(args: any): ToolRequest };
const tool = <Shape extends z.ZodRawShape>(def: ToolDef<Shape>) => def as unknown as AnyTool;

/** Checks raw arguments (from the CLI) against a tool's schema. Throws ArgError with the first problem named. */
export function parseToolArgs(def: AnyTool, raw: unknown): Record<string, unknown> {
  const result = z.strictObject(def.input).safeParse(raw ?? {});
  if (result.success) return result.data;
  const lines = result.error.issues.slice(0, 5).map((issue) => (issue.path.length ? `"${issue.path.join('.')}": ` : '') + (issue.code === 'unrecognized_keys' ? 'unknown argument.' : issue.message));
  throw new ArgError(lines.join(' '));
}

const text = (description: string) => z.string().trim().min(1).max(2000).describe(description);
const eventId = text('The event id from list_events.');
const eventPath = (id: string, rest = '') => '/api/events/' + encodeURIComponent(id) + rest;
const alertId = text('The alert id from list_alerts.');
/** What an alert watches, as a person says it. The API takes whole cents, so a price in dollars is converted here and must not have a fraction of a cent. */
const alertRule = {
  side: z.enum(['ask', 'bid']).describe('"ask" watches the best ask (the lowest price a seller wants), "bid" the best bid (the highest price a buyer offers).'),
  direction: z.enum(['below', 'above']).describe('"below" alerts when the price is at or below the amount, "above" when it is at or above it.'),
  price: z.number().positive().max(100000).refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6, 'Use dollars with at most two decimals.').describe('The amount in dollars, for example 125.5.'),
  ticketType: z.string().trim().min(1).max(80).describe('A ticket type as list_events names it. Leave it out to watch every ticket type.').optional()
};
const alertBody = (args: { side: string; direction: string; price: number; ticketType?: string }) => ({ side: args.side, direction: args.direction, priceCents: Math.round(args.price * 100), ticketType: args.ticketType ?? null });

export const TOOLS: AnyTool[] = [
  tool({
    name: 'list_events',
    title: 'List events and prices',
    description: 'List events on Tape with their latest collector prices (best ask and bid per ticket type), schedule and status. Start here to get event ids. By default it lists only the events you track. Pass scope "all" to browse every event Tape has, including ones you do not track, ones that have ended and ones nobody tracks now. Each event says whether you track it (tracking), whether it has ended (ended) and its CrowdVolt link (canonicalUrl). To follow an event you do not track yet, call join_event with its id. To add an event Tape does not have, call track_event with its CrowdVolt URL.',
    input: { scope: z.enum(['mine', 'all']).describe('"mine" (the default) lists the events you track. "all" lists every event.').optional() },
    request: (args) => ({ method: 'GET', path: args.scope === 'all' ? '/api/events?scope=all' : '/api/events' })
  }),
  tool({
    name: 'track_event',
    title: 'Track an event from a CrowdVolt URL',
    description: 'Start tracking a CrowdVolt event from its URL (https://www.crowdvolt.com/event/<slug>, or an app share link like https://link.crowdvolt.com/v/<code>). Use this when you have a URL; if the event is already on Tape and you have its id, use join_event instead. Tape reads the page and adds the event to your list. For a new event, the first collection starts when a browser slot is free; otherwise cron will try later. The response includes collection "started" or "queued_for_cron". Joining an existing event does not request an immediate collection. Limits apply: 10 page reads a day. The page read takes up to a minute.',
    input: { url: text('A CrowdVolt event URL.') },
    request: ({ url }) => ({ method: 'POST', path: '/api/events/track', body: { url } })
  }),
  tool({
    name: 'join_event',
    title: 'Follow an event Tape already has',
    description: 'Follow an event that is already on Tape (found with list_events, scope "all") so it appears in your list and Tape collects its prices for you. Use this instead of track_event when you have an event id and not a CrowdVolt URL. It reads no page and uses no daily limit. If nobody follows the event now, this starts its price collection again, as long as it has not ended and Tape is under its event limit. It fails with already_tracked if you already follow the event, and with not_found if the event does not exist, has ended, or Tape is at its event limit.',
    input: { eventId },
    request: (args) => ({ method: 'POST', path: eventPath(args.eventId, '/tracking') })
  }),
  tool({
    name: 'take_snapshot',
    title: 'Take a live snapshot',
    description: 'Start a live read of a tracked event\'s order book, stored as a collector snapshot. Returns at once with outcome "started"; the snapshot lands within a minute or two, so read get_history afterwards. Uses your daily quota (20 a day for members).',
    input: { eventId },
    request: (args) => ({ method: 'POST', path: eventPath(args.eventId, '/refresh') })
  }),
  tool({
    name: 'get_order_book',
    title: 'Read an order book',
    description: 'Read an event\'s order book: best ask and bid per ticket type and every row. Defaults to the latest complete collector snapshot; pass observationId for a specific snapshot.',
    input: { eventId, observationId: text('A snapshot id from get_history.').optional() },
    request: (args) => ({ method: 'GET', path: eventPath(args.eventId, '/order-book/' + (args.observationId ? encodeURIComponent(args.observationId) : 'latest')) })
  }),
  tool({
    name: 'get_history',
    title: 'Read price history',
    description: 'List an event\'s recent snapshots (up to 500, newest first) with best ask and bid per ticket type.',
    input: { eventId },
    request: (args) => ({ method: 'GET', path: eventPath(args.eventId, '/history') })
  }),
  tool({
    name: 'get_schedule',
    title: 'Read the collection schedule',
    description: 'Read how often an event is collected and when the next collection is due.',
    input: { eventId },
    request: (args) => ({ method: 'GET', path: eventPath(args.eventId, '/schedule') })
  }),
  tool({
    name: 'set_collection_paused',
    title: 'Pause or resume collection',
    description: 'Pause or resume automatic collection for the events you track. Events someone else also tracks keep updating. History is kept.',
    input: { paused: z.boolean() },
    request: (args) => ({ method: 'POST', path: '/api/me/collection', body: { paused: args.paused } })
  }),
  tool({
    name: 'stop_tracking',
    title: 'Stop tracking an event',
    description: 'Remove an event from your list. Its history is kept, and it keeps collecting if someone else tracks it.',
    input: { eventId },
    request: (args) => ({ method: 'DELETE', path: eventPath(args.eventId, '/tracking') })
  }),
  tool({
    name: 'list_alerts',
    title: 'List price alerts',
    description: 'List your price alerts. Pass eventId to list the ones on one event. Leave it out to list every alert you have across all events, newest first, each with its event (id, title, venue, startsAt, ended); the list is capped, and truncated says when it was. Each alert says what it watches, its amount, whether it is waiting or has been reached (matched), and when it last fired. Alerts are private to you.',
    input: { eventId: eventId.optional().describe('The event id from list_events. Leave it out to list your alerts on every event.') },
    request: (args) => ({ method: 'GET', path: args.eventId ? eventPath(args.eventId, '/alerts') : '/api/alerts' })
  }),
  tool({
    name: 'create_alert',
    title: 'Create a price alert',
    description: 'Email the owner when an event\'s best ask or best bid reaches a price, for one ticket type or any of them. It is checked after every complete collector snapshot and emails once when the price gets there, then again only after it has moved away and come back. An alert whose price is already met starts out matched, so it waits for the next crossing. Needs the event to be tracked. Limits apply per event and per day.',
    input: { eventId, ...alertRule },
    request: (args) => ({ method: 'POST', path: eventPath(args.eventId, '/alerts'), body: alertBody(args) })
  }),
  tool({
    name: 'update_alert',
    title: 'Change a price alert',
    description: 'Replace what an existing alert watches. Send the whole rule, not just the part that changes. The alert is checked again against the latest snapshot.',
    input: { eventId, alertId, ...alertRule },
    request: (args) => ({ method: 'PATCH', path: eventPath(args.eventId, '/alerts/' + encodeURIComponent(args.alertId)), body: alertBody(args) })
  }),
  tool({
    name: 'delete_alert',
    title: 'Delete a price alert',
    description: 'Delete one of your price alerts.',
    input: { eventId, alertId },
    request: (args) => ({ method: 'DELETE', path: eventPath(args.eventId, '/alerts/' + encodeURIComponent(args.alertId)) })
  }),
  tool({
    name: 'list_notifications',
    title: 'List notifications',
    description: 'List your notifications, newest first (up to 50), with how many are unread. A price alert that fires adds one, whether or not the email was sent. Each has an id, the event it is about (eventId), a title, a body, when it happened and when you read it (readAt, null while unread). They are private to you.',
    input: {},
    request: () => ({ method: 'GET', path: '/api/notifications' })
  }),
  tool({
    name: 'mark_notifications_read',
    title: 'Mark notifications read',
    description: 'Mark one notification read by its id from list_notifications, or every unread one when you leave the id out. Opening the link in an alert email does the same for that notification.',
    input: { id: text('The notification id from list_notifications. Leave it out to mark all of them.').optional() },
    request: (args) => ({ method: 'POST', path: '/api/notifications/read', body: args.id ? { id: args.id } : {} })
  })
];

/** One plain sentence per error code the agent surface can return, shared by the MCP server and the CLI. */
export const ERROR_MESSAGES: Record<string, string> = {
  invalid_token: 'The API token is missing, wrong or revoked. Create a new one in Tape under Agent access.',
  token_forbidden: 'API tokens cannot use this part of Tape.',
  token_required: 'Submitting observations needs an API token.',
  session_required: 'Sign in to Tape in a browser to manage API tokens.',
  rate_limited: 'A usage limit was reached. Try again later.',
  invalid_json: 'The request body was not valid JSON.',
  payload_too_large: 'The request was too large.',
  not_found: 'No such event, snapshot or token.',
  not_tracking: 'Track this event first. Anyone can read it, but only people who track it can refresh it, change its schedule or add snapshots.',
  impersonating: 'This is not available while viewing as another person.',
  invalid_url: 'Use a CrowdVolt event URL like https://www.crowdvolt.com/event/your-event, or an app share link (https://link.crowdvolt.com/v/<code>).',
  invalid_event: 'The event details were incomplete.',
  already_tracked: 'You already track this event.',
  too_many_events: 'Tape is at its event limit. Try again later.',
  event_in_past: 'That event has already ended.',
  lookup_required: 'The event details were not read by Tape.',
  lookup_incomplete: 'The CrowdVolt page was missing details, so the event cannot be added.',
  lookup_blocked: 'CrowdVolt blocked the page read. Try again later.',
  lookup_failed: 'Tape could not read that page. Try again later.',
  lookup_unavailable: 'Page lookups are unavailable right now.',
  collection_unavailable: 'Live snapshots are unavailable right now.',
  invalid_collection: 'Send {"paused": true} or {"paused": false}.',
  invalid_observation: 'The observation did not pass validation. See the listed errors.',
  observation_limit: 'You reached 200 agent observations for this event. Delete some first.',
  invalid_arguments: 'The tool arguments were wrong.',
  busy: 'A snapshot is already running for this event.',
  capacity: 'Tape is collecting other events right now. Try again in a minute.',
  ended: 'Collection for this event has ended.',
  not_tracked: 'This event is not tracked.',
  invalid_alert: 'An alert needs a side (ask or bid), a direction (below or above), a price in dollars and, optionally, a ticket type.',
  too_many_alerts: 'You already have the most alerts allowed on this event. Delete one first.',
  duplicate_alert: 'You already have an alert with those settings.',
  invalid_notification: 'A notification id is text. Leave it out to mark every notification read.',
  quarantined: 'The page was read but the data failed validation, so it was not saved.',
  blocked: 'CrowdVolt blocked the page read. Try again later.',
  failed: 'The page read failed. Try again later.'
};

export function describeError(code: string, status: number): string {
  return ERROR_MESSAGES[code] ?? `Request failed (${status}).`;
}
