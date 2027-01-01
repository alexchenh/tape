#!/usr/bin/env node
import { chmodSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ArgError, describeError, parseToolArgs, TOKEN_PREFIX, TOOLS } from '../../contracts/src/agent.ts';
import pluralize from 'pluralize';
import { PRIVATE_BOOL_FLAGS, PRIVATE_COMMANDS, PRIVATE_FORMATTERS, PRIVATE_HELP, PRIVATE_VALUE_FLAGS } from './private-commands.ts';

/** The tape CLI: each command runs one tool from the shared registry against the Worker API, the same requests the MCP server makes. */

export type Io = {
  env: Record<string, string | undefined>;
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  readStdin: () => Promise<string>;
  stdinIsTty: boolean;
  fetch: typeof fetch;
  configDir: string;
};

const HELP = `tape: track CrowdVolt ticket prices from the command line

Usage: tape <command> [options]

  login --token <token> [--url <url>]   Save your API token (or pipe it in on stdin)
  events [--all]                        List your tracked events with latest prices (--all: every event)
  search <words> [--live]               Find events on CrowdVolt by name, artist or venue (--live: ask CrowdVolt, not Tape's weekly list)
  track <crowdvolt-url>                 Start tracking an event
  join <event-id>                       Start tracking an event Tape already has (see events --all)
  snapshot <event-id>                   Take a live snapshot now
  book <event-id> [--observation <id>]  Show the order book
  history <event-id>                    List recent snapshots
  schedule <event-id>                   Show the collection schedule
  pause | resume                        Pause or resume collection for your events
  untrack <event-id>                    Stop tracking an event
  alerts [<event-id>] [--event <name>]  List your price alerts (on one event, on events matching a name, or all)
  alert <event-id> <ask|bid> <below|above> <dollars> [--type <ticket type>]
                                        Email you when that price is reached
  edit-alert <event-id> <alert-id> <ask|bid> <below|above> <dollars> [--type <ticket type>]
                                        Replace an alert's rule
  delete-alert <event-id> <alert-id>    Delete an alert
  notifications                         List your notifications (an alert that fires adds one)
  read <notification-id>                Mark a notification read
  read-all                              Mark every notification read

Admin only:
  users                                 List everyone
  archive-user <user-id> [--confirm]    Show who would be archived, then archive them
  restore-user <user-id>                Lift an archive
  rename-user <user-id> <first> [<last>]
  audit [--table <t>] [--row <id>] [--actor <a>] [--before <entry-id>]
  tables                                List the database tables
  table <name> [--search <text>] [--sort <column>] [--asc] [--offset <n>] [--limit <n>]
                                        Read a table's rows, credentials hidden
  coverage                              When each event was last collected
  chat-feedback [--open]                Ratings and notes on chat answers (--json for the full text)
  chat-feedback-update <id> [--done] [--reopen] [--note <text>]
                                        Mark a rating done or open again, and note what was done
  pause-all | resume-all                Pause or resume collection for everyone
  event-schedule <event-id> <pause|resume|minutes>
                                        minutes: six values, - for the default, such as -,-,-,-,60,15
${PRIVATE_HELP}
Options: --json (machine-readable output), --all, --url <url>, --help
Config: TAPE_URL and TAPE_TOKEN, or the file saved by tape login (~/.config/tape/config.json).
Exit codes: 0 success, 1 the request failed, 2 bad usage or missing configuration.`;

type Parsed = { positional: string[]; flags: Record<string, string | true> };
const VALUE_FLAGS = new Set(['event', 'token', 'url', 'observation', 'type', 'table', 'row', 'actor', 'before', 'search', 'sort', 'offset', 'limit', 'note', ...PRIVATE_VALUE_FLAGS]);

function parse(argv: string[]): Parsed {
  const positional: string[] = [], flags: Record<string, string | true> = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--') || arg === '--') { positional.push(arg); continue; }
    const [name, inline] = arg.slice(2).split(/=(.*)/s);
    if (VALUE_FLAGS.has(name)) {
      const value = inline ?? argv[++i];
      if (value === undefined) throw new ArgError(`--${name} needs a value.`);
      flags[name] = value;
    } else if (name === 'json' || name === 'help' || name === 'all' || name === 'asc' || name === 'confirm' || name === 'live' || PRIVATE_BOOL_FLAGS.includes(name)) flags[name] = true;
    else throw new ArgError(`Unknown option --${name}.`);
  }
  return { positional, flags };
}

class Failure extends Error {
  code: string;
  status: number;
  constructor(code: string, message: string, status = 0) { super(message); this.code = code; this.status = status; }
}

function readConfig(io: Io): { url?: string; token?: string } {
  try { return JSON.parse(readFileSync(join(io.configDir, 'config.json'), 'utf8')) as { url?: string; token?: string }; } catch { return {}; }
}

function resolveTarget(io: Io, flags: Parsed['flags'], needToken = true) {
  const saved = readConfig(io);
  const raw = String(flags.url ?? io.env.TAPE_URL ?? saved.url ?? '').trim().replace(/\/+$/, '');
  const token = String(flags.token ?? io.env.TAPE_TOKEN ?? saved.token ?? '').trim();
  if (!raw) throw new Failure('not_configured', 'No Tape URL. Run tape login --token <token> --url <url>, or set TAPE_URL.', 2);
  let url: URL;
  try { url = new URL(raw); } catch { throw new Failure('not_configured', `"${raw}" is not a URL.`, 2); }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) throw new Failure('not_configured', 'Use an https URL. Plain http is only allowed for localhost.', 2);
  if (needToken && !token.startsWith(TOKEN_PREFIX)) throw new Failure('not_configured', `No API token. Create one in Tape under Agent access, then run tape login --token ${TOKEN_PREFIX}…, or set TAPE_TOKEN.`, 2);
  return { base: url.origin, token };
}

async function request(io: Io, base: string, token: string, method: string, path: string, body?: unknown): Promise<unknown> {
  let response: Response;
  try {
    response = await io.fetch(base + path, { method, headers: { authorization: 'Bearer ' + token, accept: 'application/json', ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(150000) });
  } catch (error) {
    throw new Failure('network', `Could not reach ${base}: ${error instanceof Error ? error.message : 'network error'}.`, 1);
  }
  const data = await response.json().catch(() => null) as Record<string, unknown> | null;
  if (response.ok) return data;
  const code = String(data?.error ?? data?.outcome ?? 'request_failed');
  const failure = new Failure(code, describeError(code, response.status), 1);
  failure.status = response.status;
  if (data && Object.keys(data).length > 1) (failure as Failure & { details?: unknown }).details = data;
  throw failure;
}

const money = (cents: unknown) => typeof cents === 'number' ? '$' + (cents / 100).toFixed(2) : '—';
const pad = (rows: string[][]) => { const widths = rows[0].map((_, i) => Math.max(...rows.map((row) => row[i].length))); return rows.map((row) => row.map((cell, i) => cell.padEnd(widths[i])).join('  ').trimEnd()).join('\n'); };

const alertText = (a: any) => `${a.side === 'ask' ? 'best ask' : 'best bid'}${a.ticketType ? ' for ' + a.ticketType : ''} at or ${a.direction} ${money(a.priceCents)}`;

/** Alerts from every event name their event; alerts on one event do not. */
const alertTable = (alerts: any[]) => {
  const withEvent = alerts.some((a) => a.event);
  return pad([[...(withEvent ? ['EVENT'] : []), 'ID', 'ALERT', 'STATE', 'LAST FIRED'], ...alerts.map((a) => [...(withEvent ? [a.event ? a.event.id : '—'] : []), a.id, alertText(a), a.matched ? 'Reached' : 'Waiting', a.lastSentAt ?? '—'])]);
};

const FORMATTERS: Record<string, (data: any) => string> = {
  list_events: (data) => data.events.length === 0 ? 'No events. Add one with: tape track <crowdvolt-url>' : pad([['ID', 'EVENT', 'STARTS', 'ASK', 'BID', 'OBSERVED', 'STATUS'], ...data.events.map((e: any) => [e.id, e.title, String(e.startsAt).slice(0, 16), money(e.sellPriceCents), money(e.buyPriceCents), e.latestObservedAt ?? '—', e.ended ? 'ended' : e.tracking ? 'tracking' : 'not tracking'])]),
  search_events: (data) => (data.events.length === 0 ? 'Nothing found.' : pad([['EVENT', 'VENUE', 'STARTS', 'ON TAPE', 'URL'], ...data.events.map((e: any) => [e.title, [e.venue, e.city].filter(Boolean).join(', '), e.startsAt.slice(0, 10), e.tracking ? 'tracking' : e.eventId ? 'yes' : '—', e.url])])) + (data.cached ? '\nFrom Tape’s weekly list. Add --live to ask CrowdVolt.' : ''),
  join_event: (data) => `Now tracking ${data.eventId}.`,
  track_event: (data) => data.joined ? `Now tracking ${data.eventId}.` : `Now tracking ${data.event?.id}: ${data.event?.title}.`,
  take_snapshot: (data) => data.outcome === 'started' ? 'Snapshot started. It lands in a minute or two. Run history to see it.' : `Snapshot ${data.outcome}.`,
  get_history: (data) => data.history.length === 0 ? 'No snapshots yet.' : pad([['OBSERVED', 'SOURCE', 'STATUS', 'ASK', 'BID', 'ID'], ...data.history.map((h: any) => [h.observedAt, h.source, h.status, money(h.sellPriceCents), money(h.buyPriceCents), h.observationId])]),
  get_order_book: (data) => !data.snapshot ? 'No snapshot yet.' : `Snapshot ${data.snapshot.observationId} (${data.snapshot.source}, ${data.snapshot.observedAt})\n` + pad([['TYPE', 'ASK', 'BID'], ...data.prices.map((p: any) => [p.ticketType, money(p.bestAskCents), money(p.bestBidCents)])]),
  submit_observation: (data) => `Stored ${data.observationId} (${data.status}, visible only to you).` + (data.superseded ? ` Replaced ${data.superseded}.` : ''),
  delete_observation: (data) => `Deleted ${data.observationId}.`,
  set_collection_paused: (data) => data.paused ? 'Collection paused for your events.' : 'Collection resumed for your events.',
  stop_tracking: () => 'Stopped tracking.',
  list_alerts: (data) => data.alerts.length === 0 ? 'No alerts. Add one with: tape alert <event-id> <ask|bid> <below|above> <dollars>' : alertTable(data.alerts) + (data.truncated ? '\nShowing the newest ' + data.alerts.length + ' alerts.' : ''),
  create_alert: (data) => `Alert ${data.alert.id} added: ${alertText(data.alert)}.`,
  update_alert: () => 'Alert updated.',
  delete_alert: () => 'Alert deleted.',
  list_users: (data) => pad([['ID', 'EMAIL', 'NAME', 'ROLE', 'STATE'], ...data.users.map((u: any) => [u.id, u.email, [u.firstName, u.lastName].filter(Boolean).join(' ') || '—', u.role, u.archivedAt ? 'archived' : 'active'])]) + (data.confirm ? `\n\nNothing changed. Archiving removes them from every event and deletes their alerts. To do it, run: ${data.confirm}` : ''),
  archive_user: (data) => data.alreadyArchived ? 'Already archived.' : 'Archived.',
  restore_user: (data) => data.alreadyActive ? 'They were not archived.' : 'Restored.',
  rename_user: () => 'Name saved.',
  list_audit_log: (data) => data.entries.length === 0 ? 'No entries.' : pad([['ID', 'WHEN', 'WHO', 'CHANGE', 'ROW'], ...data.entries.map((e: any) => [e.id, e.at, e.actor, `${e.op} ${e.table}`, e.rowId])]) + (data.next ? `\nOlder: tape audit --before ${data.next}` : ''),
  list_chat_feedback: (data) => data.feedback.length === 0 ? 'No feedback yet.' : data.feedback.map((f: any) => [`${f.at}  ${f.rating}  ${f.model}${f.mine ? '' : '  from ' + f.userId}${f.doneAt ? '  done' : ''}`, `  ID: ${f.id}`, f.note ? `  Note: ${f.note}` : '', f.adminNote ? `  Done about it: ${f.adminNote}` : '', f.question ? `  Asked: ${f.question.replace(/\s+/g, ' ').slice(0, 200)}` : '', f.answer ? `  Answer: ${f.answer.replace(/\s+/g, ' ').slice(0, 200)}` : ''].filter(Boolean).join('\n')).join('\n\n'),
  update_chat_feedback: (data) => data.doneAt ? 'Saved. Marked done.' : 'Saved. Still open.',
  list_tables: (data) => pad([['TABLE', 'ROWS'], ...data.tables.map((t: any) => [t.name, String(t.rows)])]),
  read_table: (data) => data.rows.length === 0 ? 'No rows.' : data.rows.map((row: any) => data.columns.map((column: any) => `${column.name}: ${String(row[column.name] ?? 'null').replace(/\s+/g, ' ').slice(0, 200)}`).join('\n')).join('\n\n') + `\n\n${data.offset + 1}-${data.offset + data.rows.length} of ${data.total}`,
  get_coverage: (data) => `Collection: ${data.health.state}. ${data.health.recent.succeeded} of ${data.health.recent.tries} tries stored a snapshot in the last ${data.health.recent.hours} hours.\n\n` + pad([['ID', 'EVENT', 'LAST COLLECTED', 'PARTIAL'], ...data.events.map((e: any) => [e.eventId, e.title, e.latestObservedAt ?? '—', e.partialSnapshots ?? 0])]),
  set_global_collection: (data) => data.paused ? 'Collection paused for everyone.' : 'Collection resumed for everyone.',
  set_event_schedule: () => 'Schedule saved.',
  list_notifications: (data) => data.notifications.length === 0 ? 'No notifications. They appear when a price alert fires.' : `${data.unread} unread\n` + pad([['ID', 'WHEN', 'STATE', 'NOTIFICATION'], ...data.notifications.map((n: any) => [n.id, n.createdAt, n.readAt ? 'read' : 'unread', `${n.title}. ${n.body}`])]),
  mark_notifications_read: (data) => data.read ? 'Marked read.' : 'Nothing to mark: already read.',
  ...PRIVATE_FORMATTERS
};

export type Command = {
  /** The tool it runs, which may depend on a flag. */
  tool: string | ((flags: Record<string, string | true>) => string);
  positional: number;
  /** The last positional argument may be left out. */
  optional?: boolean;
  args(p: string[], flags: Record<string, string | true>, io: Io): Promise<Record<string, unknown>> | Record<string, unknown>;
  /** Adds what the person needs next to the reply, before it is printed. */
  finish?(data: any, positional: string[], flags: Record<string, string | true>): unknown;
  /** A reply that arrived but means the command did not do what was asked, so it exits 1. */
  failed?(data: any): boolean;
};

export const COMMANDS: Record<string, Command> = {
  events: { tool: 'list_events', positional: 0, args: (_, flags) => flags.all ? { scope: 'all' } : {} },
  search: { tool: 'search_events', positional: 1, args: ([query], flags) => ({ query, ...(flags.live ? { live: true } : {}) }) },
  track: { tool: 'track_event', positional: 1, args: ([url]) => ({ url }) },
  join: { tool: 'join_event', positional: 1, args: ([eventId]) => ({ eventId }) },
  snapshot: { tool: 'take_snapshot', positional: 1, args: ([eventId]) => ({ eventId }) },
  book: { tool: 'get_order_book', positional: 1, args: ([eventId], flags) => ({ eventId, ...(flags.observation ? { observationId: flags.observation } : {}) }) },
  history: { tool: 'get_history', positional: 1, args: ([eventId]) => ({ eventId }) },
  schedule: { tool: 'get_schedule', positional: 1, args: ([eventId]) => ({ eventId }) },
  pause: { tool: 'set_collection_paused', positional: 0, args: () => ({ paused: true }) },
  resume: { tool: 'set_collection_paused', positional: 0, args: () => ({ paused: false }) },
  untrack: { tool: 'stop_tracking', positional: 1, args: ([eventId]) => ({ eventId }) },
  alerts: { tool: 'list_alerts', positional: 1, optional: true, args: ([eventId], flags) => eventId ? { eventId } : typeof flags.event === 'string' ? { event: flags.event } : {} },
  alert: { tool: 'create_alert', positional: 4, args: ([eventId, side, direction, price], flags) => ({ eventId, side, direction, price: Number(price), ...(flags.type ? { ticketType: flags.type } : {}) }) },
  'edit-alert': { tool: 'update_alert', positional: 5, args: ([eventId, alertId, side, direction, price], flags) => ({ eventId, alertId, side, direction, price: Number(price), ...(flags.type ? { ticketType: flags.type } : {}) }) },
  'delete-alert': { tool: 'delete_alert', positional: 2, args: ([eventId, alertId]) => ({ eventId, alertId }) },
  notifications: { tool: 'list_notifications', positional: 0, args: () => ({}) },
  read: { tool: 'mark_notifications_read', positional: 1, args: ([id]) => ({ id }) },
  'read-all': { tool: 'mark_notifications_read', positional: 0, args: () => ({}) },
  users: { tool: 'list_users', positional: 0, args: () => ({}) },
  'archive-user': {
    // Without --confirm it only shows who would be archived.
    tool: (flags) => flags.confirm ? 'archive_user' : 'list_users',
    positional: 1,
    args: ([userId], flags) => flags.confirm ? { userId } : {},
    finish: (data, [userId], flags) => {
      if (flags.confirm) return data;
      const users = data.users.filter((user: any) => user.id === userId);
      return { users, ...(users.length ? { confirm: `tape archive-user ${userId} --confirm` } : {}) };
    },
    failed: (data) => Array.isArray(data.users) && data.users.length === 0
  },
  'restore-user': { tool: 'restore_user', positional: 1, args: ([userId]) => ({ userId }) },
  'rename-user': { tool: 'rename_user', positional: 3, optional: true, args: ([userId, firstName, lastName]) => ({ userId, firstName, ...(lastName ? { lastName } : {}) }) },
  audit: { tool: 'list_audit_log', positional: 0, args: (_, flags) => ({ ...(flags.table ? { table: flags.table } : {}), ...(flags.row ? { rowId: flags.row } : {}), ...(flags.actor ? { actor: flags.actor } : {}), ...(flags.before ? { before: Number(flags.before) } : {}) }) },
  coverage: { tool: 'get_coverage', positional: 0, args: () => ({}) },
  tables: { tool: 'list_tables', positional: 0, args: () => ({}) },
  table: { tool: 'read_table', positional: 1, args: ([table], flags) => ({ table, ...(flags.search ? { search: flags.search } : {}), ...(flags.sort ? { sort: flags.sort } : {}), ...(flags.asc ? { direction: 'asc' } : {}), ...(flags.offset ? { offset: Number(flags.offset) } : {}), ...(flags.limit ? { limit: Number(flags.limit) } : {}) }) },
  'chat-feedback': { tool: 'list_chat_feedback', positional: 0, args: (_, flags) => flags.open ? { open: true } : {} },
  'chat-feedback-update': { tool: 'update_chat_feedback', positional: 1, args: ([id], flags) => ({ id, ...(flags.done ? { done: true } : flags.reopen ? { done: false } : {}), ...(typeof flags.note === 'string' ? { note: flags.note } : {}) }) },
  'pause-all': { tool: 'set_global_collection', positional: 0, args: () => ({ paused: true }) },
  'resume-all': { tool: 'set_global_collection', positional: 0, args: () => ({ paused: false }) },
  'event-schedule': {
    tool: 'set_event_schedule',
    positional: 2,
    args: ([eventId, change]) => change === 'pause' || change === 'resume' ? { eventId, paused: change === 'pause' } : { eventId, cadence: change.split(',').map((entry) => entry === '-' ? null : Number(entry)) }
  },
  ...PRIVATE_COMMANDS
};

async function login(io: Io, flags: Parsed['flags']): Promise<{ email: string; role: string }> {
  let token = typeof flags.token === 'string' ? flags.token : '';
  if (!token && !io.stdinIsTty) token = (await io.readStdin()).trim();
  if (!token) throw new ArgError('login needs --token <token>, or the token piped in on stdin.');
  const saved = readConfig(io);
  const { base } = resolveTarget(io, { ...flags, token }, false);
  const me = await request(io, base, token, 'GET', '/api/me') as { email: string; role: string };
  mkdirSync(io.configDir, { recursive: true, mode: 0o700 });
  const file = join(io.configDir, 'config.json');
  writeFileSync(file, JSON.stringify({ ...saved, url: base, token }, null, 2) + '\n', { mode: 0o600 });
  chmodSync(file, 0o600);
  return me;
}

export async function run(argv: string[], io: Io): Promise<number> {
  const json = argv.includes('--json');
  const fail = (code: string, message: string, status: number, exit: number, details?: unknown) => {
    if (json) io.stdout(JSON.stringify({ error: code, message, ...(status ? { status } : {}), ...(details ? { details } : {}) }) + '\n');
    else io.stderr(`Error: ${message}${code && !['not_configured', 'usage'].includes(code) ? ` (${code})` : ''}\n` + (details ? JSON.stringify(details) + '\n' : ''));
    return exit;
  };
  try {
    const { positional, flags } = parse(argv);
    const [command, ...rest] = positional;
    if (flags.help || !command || command === 'help') { io.stdout(HELP + '\n'); return command || flags.help ? 0 : 2; }
    if (command === 'login') {
      const me = await login(io, flags);
      io.stdout(json ? JSON.stringify({ ok: true, ...me }) + '\n' : `Signed in as ${me.email} (${me.role}). Saved to ${join(io.configDir, 'config.json')}.\n`);
      return 0;
    }
    const spec = COMMANDS[command];
    if (!spec) throw new ArgError(`Unknown command "${command}". Run tape --help.`);
    if (rest.length !== spec.positional && !(spec.optional && rest.length === spec.positional - 1)) throw new ArgError(`tape ${command} takes ${spec.optional ? 'up to ' : ''}${pluralize('argument', spec.positional, true)}.`);
    const args = await spec.args(rest, flags, io);
    const toolName = typeof spec.tool === 'string' ? spec.tool : spec.tool(flags);
    const tool = TOOLS.find((item) => item.name === toolName)!;
    const api = tool.request(parseToolArgs(tool, args));
    const { base, token } = resolveTarget(io, flags);
    const data = await request(io, base, token, api.method, api.path, api.body);
    const output: any = spec.finish ? spec.finish(data ?? {}, rest, flags) : data;
    io.stdout(json ? JSON.stringify(output) + '\n' : FORMATTERS[toolName](output ?? {}) + '\n');
    return spec.failed?.(output) ? 1 : 0;
  } catch (error) {
    if (error instanceof ArgError) return fail('usage', error.message, 0, 2);
    if (error instanceof Failure) return fail(error.code, error.message, error.status, error.code === 'not_configured' ? 2 : 1, (error as Failure & { details?: unknown }).details);
    throw error;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const configHome = process.env.XDG_CONFIG_HOME || join(homedir(), '.config');
  const code = await run(process.argv.slice(2), {
    env: process.env,
    stdout: (text) => { process.stdout.write(text); },
    stderr: (text) => { process.stderr.write(text); },
    readStdin: async () => { const chunks: Buffer[] = []; for await (const chunk of process.stdin) chunks.push(chunk as Buffer); return Buffer.concat(chunks).toString('utf8'); },
    stdinIsTty: !!process.stdin.isTTY,
    fetch,
    configDir: join(configHome, 'tape')
  });
  process.exitCode = code;
}
