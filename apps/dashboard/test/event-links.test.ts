import assert from 'node:assert/strict';
import test from 'node:test';
import { namedEvents, remarkEventLinks } from '../src/lib/event-links.ts';

const part = (output: unknown) => ({ type: 'tool-x', output });
const event = (id: string, title: string) => ({ id, title, startsAt: '2099-01-01T00:00:00Z' });

test('events are read from tool results, and nothing else with a title', () => {
  assert.deepEqual(namedEvents([
    part({ accepted: true, event: event('ocula', 'Ocula') }),
    part({ chart: { kind: 'price', eventId: 'black', title: 'William Black', points: [] } }),
    part({ events: [{ eventId: null, title: 'Not On Tape', startsAt: 'x' }, { eventId: 'pacho', title: 'San Pacho', startsAt: 'x' }] }),
    part({ alerts: [{ id: 'a1', event: event('lyny', 'LYNY') }] }),
    part({ card: { title: 'Create alert' }, notifications: [{ id: 'n1', eventId: 'lyny', title: 'LYNY reached $90' }] })
  ]).map((item) => [item.title, item.href]), [['William Black', '/events/black'], ['San Pacho', '/events/pacho'], ['Ocula', '/events/ocula'], ['LYNY', '/events/lyny']]);
});

test('a title with characters nobody can see still links', () => {
  const events = namedEvents([{ output: { events: [{ id: 'omnom', title: 'OMNOM, \uFEFFPedroz', startsAt: 'x' }] } }]);
  assert.deepEqual(events.map((item) => item.title), ['OMNOM, Pedroz']);
  const tree = { type: 'root', children: [{ type: 'paragraph', children: [{ type: 'text', value: 'Try OMNOM, Pedroz next.' }] }] };
  remarkEventLinks(events)(tree);
  assert.deepEqual(tree.children[0].children.map((node) => node.type), ['text', 'link', 'text']);
});

test('a title two events share is not linked', () => {
  assert.deepEqual(namedEvents([part({ events: [event('one', 'Ocula'), event('two', 'Ocula')] })]), []);
});

type Node = { type: string; value?: string; url?: string; children?: Node[] };
const text = (value: string): Node => ({ type: 'text', value });
const show = (node: Node): string => node.type === 'link' ? `[${node.children!.map(show).join('')}](${node.url})` : node.value ?? node.children!.map(show).join('');

test('the first whole mention of each event is linked, and code and links are left alone', () => {
  const tree: Node = { type: 'root', children: [
    { type: 'paragraph', children: [text('Tracking '), { type: 'strong', children: [text('Ocula')] }, text(' next to Oculata. Ocula again.')] },
    { type: 'paragraph', children: [{ type: 'link', url: 'https://example.test', children: [text('LYNY (live)')] }, { type: 'inlineCode', value: 'LYNY (live)' }, text(' and LYNY (live).')] }
  ] };
  remarkEventLinks([{ title: 'LYNY (live)', href: '/events/lyny' }, { title: 'Ocula', href: '/events/ocula' }])(tree);
  assert.equal(show(tree), 'Tracking [Ocula](/events/ocula) next to Oculata. Ocula again.[LYNY (live)](https://example.test)LYNY (live) and [LYNY (live)](/events/lyny).');
});
