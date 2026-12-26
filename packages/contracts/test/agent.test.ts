import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { ArgError, describeError, ERROR_MESSAGES, parseToolArgs, PUBLIC_TOOLS, TOKEN_PREFIX, TOOLS } from '../src/agent.ts';

test('every tool has a unique name, a description and a zod schema that rejects bad arguments', () => {
  assert.equal(new Set(TOOLS.map((tool) => tool.name)).size, TOOLS.length);
  for (const tool of TOOLS) {
    assert.ok(tool.description.length > 30, tool.name);
    const required = Object.entries(tool.input).filter(([, schema]) => !schema.safeParse(undefined).success);
    if (required.length) assert.throws(() => parseToolArgs(tool, {}), ArgError, tool.name);
  }
  assert.throws(() => parseToolArgs(TOOLS[0], { surprise: 1 }), /unknown argument/);
});

test('tools build the API requests the Worker serves', () => {
  const byName = (name: string, args: Record<string, unknown>) => { const tool = TOOLS.find((item) => item.name === name)!; return tool.request(parseToolArgs(tool, args)); };
  assert.deepEqual(byName('list_events', {}), { method: 'GET', path: '/api/events' });
  assert.deepEqual(byName('list_events', { scope: 'mine' }), { method: 'GET', path: '/api/events' });
  assert.deepEqual(byName('list_events', { scope: 'all' }), { method: 'GET', path: '/api/events?scope=all' });
  assert.throws(() => byName('list_events', { scope: 'everyone' }), ArgError);
  assert.deepEqual(byName('join_event', { eventId: 'a/b c' }), { method: 'POST', path: '/api/events/a%2Fb%20c/tracking' });
  assert.deepEqual(byName('take_snapshot', { eventId: 'a/b c' }), { method: 'POST', path: '/api/events/a%2Fb%20c/refresh' });
  assert.deepEqual(byName('get_order_book', { eventId: 'e' }), { method: 'GET', path: '/api/events/e/order-book/latest' });
  assert.deepEqual(byName('set_collection_paused', { paused: false }), { method: 'POST', path: '/api/me/collection', body: { paused: false } });
  assert.throws(() => byName('set_collection_paused', { paused: 'true' }), ArgError);
  assert.throws(() => byName('track_event', { url: '' }), ArgError);
});

test('alert tools take dollars and send whole cents, and a rule is always complete', () => {
  const byName = (name: string, args: Record<string, unknown>) => { const tool = TOOLS.find((item) => item.name === name)!; return tool.request(parseToolArgs(tool, args)); };
  const rule = { side: 'ask', direction: 'below', price: 125.5 };
  assert.deepEqual(byName('list_alerts', { eventId: 'e' }), { method: 'GET', path: '/api/events/e/alerts' });
  assert.deepEqual(byName('list_alerts', {}), { method: 'GET', path: '/api/alerts' });
  assert.deepEqual(byName('list_alerts', { event: 'Tom & Jerry' }), { method: 'GET', path: '/api/alerts?event=Tom%20%26%20Jerry' });
  assert.deepEqual(byName('create_alert', { eventId: 'e', ...rule }), { method: 'POST', path: '/api/events/e/alerts', body: { side: 'ask', direction: 'below', priceCents: 12550, ticketType: null } });
  assert.deepEqual(byName('create_alert', { eventId: 'e', ...rule, side: 'bid', direction: 'above', price: 0.29, ticketType: ' VIP ' }), { method: 'POST', path: '/api/events/e/alerts', body: { side: 'bid', direction: 'above', priceCents: 29, ticketType: 'VIP' } });
  assert.deepEqual(byName('update_alert', { eventId: 'e', alertId: 'a/1', ...rule }), { method: 'PATCH', path: '/api/events/e/alerts/a%2F1', body: { side: 'ask', direction: 'below', priceCents: 12550, ticketType: null } });
  assert.deepEqual(byName('delete_alert', { eventId: 'e', alertId: 'a1' }), { method: 'DELETE', path: '/api/events/e/alerts/a1' });
  assert.deepEqual(byName('list_notifications', {}), { method: 'GET', path: '/api/notifications' });
  assert.deepEqual(byName('mark_notifications_read', { id: 'n1' }), { method: 'POST', path: '/api/notifications/read', body: { id: 'n1' } });
  assert.deepEqual(byName('mark_notifications_read', {}), { method: 'POST', path: '/api/notifications/read', body: {} });
  for (const bad of [{ price: 0 }, { price: -5 }, { price: 10.005 }, { price: 100001 }, { price: '12' }, { side: 'mid' }, { direction: 'under' }, { ticketType: '' }, { surprise: 1 }]) assert.throws(() => byName('create_alert', { eventId: 'e', ...rule, ...bad }), ArgError, JSON.stringify(bad));
  assert.throws(() => byName('update_alert', { eventId: 'e', ...rule }), ArgError, 'an update names the alert');
});

test('no tool writes price data: agents track events, read prices and manage their own alerts and notifications, nothing else', () => {
  assert.deepEqual(PUBLIC_TOOLS.map((item) => item.name).sort(), ['create_alert', 'delete_alert', 'get_history', 'get_order_book', 'get_schedule', 'join_event', 'list_alerts', 'list_events', 'list_notifications', 'mark_notifications_read', 'search_events', 'set_collection_paused', 'stop_tracking', 'take_snapshot', 'track_event', 'update_alert']);
});

test('error codes have a plain sentence, and unknown ones fall back to the status', () => {
  assert.match(describeError('rate_limited', 429), /limit/);
  assert.equal(describeError('something_new', 500), 'Request failed (500).');
  for (const message of Object.values(ERROR_MESSAGES)) assert.match(message, /^[A-Z].*[.]$/);
  assert.equal(TOKEN_PREFIX, 'tape_');
});
