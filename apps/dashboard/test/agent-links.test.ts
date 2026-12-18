import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { buildAgentPromptMenu, CLAUDE_CODE_MAX_PROMPT_CHARACTERS } from '../src/lib/agent-links.ts';
import { buildAgentPrompt } from '../src/lib/agent-prompt.ts';

test('builds prompt destinations with the expected URLs and accurate kinds', () => {
  const prompt = 'Set up Tape.\nKeep the token private.';
  const menu = buildAgentPromptMenu(prompt, false);

  assert.equal(menu.kind, 'send');
  if (menu.kind !== 'send') return;
  assert.deepEqual(menu.targets, [
    {
      id: 'claude',
      name: 'Claude',
      kind: 'Web',
      action: { kind: 'open', url: 'https://claude.ai/new?q=Set%20up%20Tape.%0AKeep%20the%20token%20private.' }
    },
    {
      id: 'claude-code',
      name: 'Claude Code',
      kind: 'CLI',
      action: { kind: 'protocol', url: 'claude-cli://open?q=Set%20up%20Tape.%0AKeep%20the%20token%20private.' }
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
      id: 'devin',
      name: 'Devin',
      kind: 'Web',
      action: { kind: 'copy-and-open', url: 'https://app.devin.ai' }
    }
  ]);
});

test('a prompt with a fresh token exposes copy only', () => {
  const token = 'tape_' + 'x'.repeat(43);
  const prompt = buildAgentPrompt('https://tape.example.test', token, true);

  assert.deepEqual(buildAgentPromptMenu(prompt, true), { kind: 'copy-only' });
});

test('oversized encoded links copy the prompt for that target', () => {
  const menu = buildAgentPromptMenu('é'.repeat(1_400), false);

  assert.equal(menu.kind, 'send');
  if (menu.kind !== 'send') return;
  assert.deepEqual(menu.targets.slice(0, 4).map(({ name, action }) => [name, action.kind]), [
    ['Claude', 'copy'],
    ['Claude Code', 'copy'],
    ['ChatGPT', 'copy'],
    ['Grok', 'copy']
  ]);
  assert.equal(menu.targets[4].action.kind, 'copy-and-open');
});

test('Claude Code copies prompts that exceed its documented limit', () => {
  const menu = buildAgentPromptMenu('x'.repeat(CLAUDE_CODE_MAX_PROMPT_CHARACTERS + 1), false);

  assert.equal(menu.kind, 'send');
  if (menu.kind !== 'send') return;
  assert.deepEqual(menu.targets[1], {
    id: 'claude-code',
    name: 'Claude Code',
    kind: 'CLI',
    action: { kind: 'copy' }
  });
  assert.equal(menu.targets[0].action.kind, 'open');
  assert.equal(menu.targets[2].action.kind, 'open');
});
