export const MAX_AGENT_URL_LENGTH = 8_000;
export const CLAUDE_CODE_MAX_PROMPT_CHARACTERS = 5_000;

export type AgentPromptTargetId = 'claude' | 'claude-code' | 'chatgpt' | 'grok' | 'devin';
export type AgentPromptTargetKind = 'CLI' | 'Web';

export type AgentPromptTarget = {
  id: AgentPromptTargetId;
  name: string;
  kind: AgentPromptTargetKind;
  action:
    | { kind: 'open'; url: string }
    | { kind: 'protocol'; url: string }
    | { kind: 'copy' }
    | { kind: 'copy-and-open'; url: string };
};

export type AgentPromptMenu =
  | { kind: 'copy-only' }
  | { kind: 'send'; targets: AgentPromptTarget[] };

type PrefillTarget = {
  kind: 'prefill';
  id: Exclude<AgentPromptTargetId, 'devin'>;
  name: string;
  targetKind: AgentPromptTargetKind;
  buildUrl: (prompt: string) => string;
  maxPromptCharacters?: number;
};

type CopyAndOpenTarget = {
  kind: 'copy-and-open';
  id: 'devin';
  name: 'Devin';
  targetKind: 'Web';
  url: string;
};

type AgentPromptTargetDefinition = PrefillTarget | CopyAndOpenTarget;

const TARGETS: AgentPromptTargetDefinition[] = [
  {
    kind: 'prefill',
    id: 'claude',
    name: 'Claude',
    targetKind: 'Web',
    buildUrl: (prompt) => 'https://claude.ai/new?q=' + encodeURIComponent(prompt)
  },
  {
    kind: 'prefill',
    id: 'claude-code',
    name: 'Claude Code',
    targetKind: 'CLI',
    buildUrl: (prompt) => 'claude-cli://open?q=' + encodeURIComponent(prompt),
    maxPromptCharacters: CLAUDE_CODE_MAX_PROMPT_CHARACTERS
  },
  {
    kind: 'prefill',
    id: 'chatgpt',
    name: 'ChatGPT',
    targetKind: 'Web',
    buildUrl: (prompt) => 'https://chatgpt.com/?q=' + encodeURIComponent(prompt)
  },
  {
    kind: 'prefill',
    id: 'grok',
    name: 'Grok',
    targetKind: 'Web',
    buildUrl: (prompt) => 'https://grok.com/?q=' + encodeURIComponent(prompt)
  },
  {
    kind: 'copy-and-open',
    id: 'devin',
    name: 'Devin',
    targetKind: 'Web',
    url: 'https://app.devin.ai'
  }
];

function buildTarget(definition: AgentPromptTargetDefinition, prompt: string): AgentPromptTarget {
  if (definition.kind === 'copy-and-open') {
    return {
      id: definition.id,
      name: definition.name,
      kind: definition.targetKind,
      action: { kind: 'copy-and-open', url: definition.url }
    };
  }

  const url = definition.buildUrl(prompt);
  const exceedsPromptLimit = definition.maxPromptCharacters !== undefined && prompt.length > definition.maxPromptCharacters;
  const exceedsUrlLimit = url.length > MAX_AGENT_URL_LENGTH;
  return {
    id: definition.id,
    name: definition.name,
    kind: definition.targetKind,
    action: exceedsPromptLimit || exceedsUrlLimit
      ? { kind: 'copy' }
      : { kind: definition.id === 'claude-code' ? 'protocol' : 'open', url }
  };
}

export function buildAgentPromptMenu(prompt: string, containsFreshToken: boolean): AgentPromptMenu {
  if (containsFreshToken) return { kind: 'copy-only' };
  return { kind: 'send', targets: TARGETS.map((target) => buildTarget(target, prompt)) };
}
