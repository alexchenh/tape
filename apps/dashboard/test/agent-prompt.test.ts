import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { buildAgentPrompt, TOKEN_PLACEHOLDER } from '../src/lib/agent-prompt.ts';
import { PUBLIC_TOOLS } from '../../../packages/contracts/src/agent.ts';

test('the prompt carries the real token only when given one, otherwise the placeholder', () => {
  const secret = 'tape_' + 'x'.repeat(43);
  const withToken = buildAgentPrompt('https://tape.example.test', secret);
  assert.ok(withToken.includes(secret));
  assert.ok(!withToken.includes(TOKEN_PLACEHOLDER));
  const generic = buildAgentPrompt('https://tape.example.test');
  assert.ok(generic.includes(TOKEN_PLACEHOLDER) && !generic.includes('tape_'));
});

test('the prompt names the MCP URL, both clients, the CLI and the example tasks', () => {
  const prompt = buildAgentPrompt('https://tape.example.test');
  for (const needle of ['https://tape.example.test/mcp', 'claude mcp add --transport http tape', '[mcp_servers.tape]', 'bearer_token_env_var', 'pnpm tape login', 'track_event', 'take_snapshot', 'create_alert', 'tape alert']) assert.ok(prompt.includes(needle), needle);
});

test('with sign-in available the MCP line is just the server URL, and the token path stays as the fallback', () => {
  const prompt = buildAgentPrompt('https://tape.example.test', undefined, true);
  assert.match(prompt, /claude mcp add --transport http tape https:\/\/tape\.example\.test\/mcp\n/);
  assert.match(prompt, /codex mcp login tape/);
  assert.match(prompt, /Option 2: MCP with an API token/);
  assert.match(prompt, /Option 3: the tape CLI/);
  // The sign-in option never carries a token argument.
  const signInSection = prompt.slice(prompt.indexOf('## Option 1'), prompt.indexOf('## Option 2'));
  assert.ok(!signInSection.includes('Bearer') && !signInSection.includes(TOKEN_PLACEHOLDER));
});

test('without sign-in the prompt is the token-only setup', () => {
  const prompt = buildAgentPrompt('https://tape.example.test', undefined, false);
  assert.ok(!prompt.includes('codex mcp login') && !prompt.includes('Authenticate'));
  assert.match(prompt, /Option 1: MCP with an API token/);
  assert.match(prompt, /Option 2: the tape CLI/);
});

test('the prompt lists exactly the tools the server offers, and claims no price writing', () => {
  const prompt = buildAgentPrompt('https://tape.example.test');
  const listed = prompt.match(/^Tools: (.+)\.$/m)![1].split(', ');
  assert.deepEqual(listed, PUBLIC_TOOLS.map((tool) => tool.name));
  assert.ok(!/submit/i.test(prompt));
});
