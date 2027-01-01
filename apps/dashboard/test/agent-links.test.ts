import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { buildAgentPromptMenu } from '../src/lib/agent-links.ts';
import { buildAgentPrompt } from '../src/lib/agent-prompt.ts';

const ORIGIN = 'https://tape.example.test';

test('builds prompt destinations with the expected URLs and accurate kinds', () => {
  const prompt = 'Set up Tape.\nKeep the token private.';
  const menu = buildAgentPromptMenu(prompt, false, ORIGIN);

  assert.equal(menu.kind, 'send');
  if (menu.kind !== 'send') return;
  assert.deepEqual(menu.targets, [
    {
      id: 'claude',
      name: 'Claude',
      kind: 'Web',
      action: {
        kind: 'copy-and-open',
        url: 'https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=Tape&connectorUrl=https%3A%2F%2Ftape.example.test%2Fmcp',
        copy: { text: 'https://tape.example.test/mcp', notice: 'Copied the Tape URL. In Claude, confirm Add custom connector. If the form is empty, paste it.' }
      }
    },
    {
      id: 'chatgpt',
      name: 'ChatGPT',
      kind: 'Web',
      action: { kind: 'open', url: 'https://chatgpt.com/?q=Set%20up%20Tape.%0AKeep%20the%20token%20private.' }
    },
    {
      id: 'grok',
      name: 'Grok',
      kind: 'Web',
      action: { kind: 'open', url: 'https://grok.com/?q=Set%20up%20Tape.%0AKeep%20the%20token%20private.' }
    },
    {
      id: 'gemini',
      name: 'Gemini',
      kind: 'Web',
      action: {
        kind: 'copy-and-open',
        url: 'https://gemini.google.com/apps',
        copy: { text: 'https://tape.example.test/mcp', notice: 'Copied the Tape URL. In Gemini, open Connected Apps, add a custom app and paste it.' }
      }
    }
  ]);
});

test('a prompt with a fresh token exposes copy only', () => {
  const token = 'tape_' + 'x'.repeat(43);
  const prompt = buildAgentPrompt('https://tape.example.test', token, true);

  assert.deepEqual(buildAgentPromptMenu(prompt, true, ORIGIN), { kind: 'copy-only' });
});

test('oversized encoded links copy the prompt for that target', () => {
  const menu = buildAgentPromptMenu('é'.repeat(1_400), false, ORIGIN);

  assert.equal(menu.kind, 'send');
  if (menu.kind !== 'send') return;
  assert.deepEqual(menu.targets.slice(1, 3).map(({ name, action }) => [name, action.kind]), [
    ['ChatGPT', 'copy'],
    ['Grok', 'copy']
  ]);
  assert.equal(menu.targets[3].action.kind, 'copy-and-open');
});

test('lists Claude, ChatGPT, Grok and Gemini in that order, all web', () => {
  const menu = buildAgentPromptMenu('short', false, ORIGIN);
  assert.equal(menu.kind, 'send');
  if (menu.kind !== 'send') return;
  assert.deepEqual(menu.targets.map(({ name, kind }) => [name, kind]), [
    ['Claude', 'Web'],
    ['ChatGPT', 'Web'],
    ['Grok', 'Web'],
    ['Gemini', 'Web']
  ]);
});
