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
    | { kind: 'copy-and-open'; url: string; copy?: { text: string; notice: string } };
};

export type AgentPromptMenu =
  | { kind: 'copy-only' }
  | { kind: 'send'; targets: AgentPromptTarget[] };

type PrefillTarget = {
  kind: 'prefill';
  id: Exclude<AgentPromptTargetId, 'devin' | 'claude'>;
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

/** Claude web cannot add a connector from a chat, so this opens the Add custom connector dialog with the server URL prefilled. */
type ConnectorTarget = {
  kind: 'connector';
  id: 'claude';
  name: 'Claude';
  targetKind: 'Web';
  buildUrl: (serverUrl: string) => string;
};

type AgentPromptTargetDefinition = PrefillTarget | CopyAndOpenTarget | ConnectorTarget;

const TARGETS: AgentPromptTargetDefinition[] = [
  {
    kind: 'connector',
    id: 'claude',
    name: 'Claude',
    targetKind: 'Web',
    // Documented install link: https://claude.com/docs/connectors/building/directory-vs-custom
    buildUrl: (serverUrl) => 'https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=Tape&connectorUrl=' + encodeURIComponent(serverUrl)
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

function buildTarget(definition: AgentPromptTargetDefinition, prompt: string, origin: string): AgentPromptTarget {
  if (definition.kind === 'connector') {
    const serverUrl = origin + '/mcp';
    return {
      id: definition.id,
      name: definition.name,
      kind: definition.targetKind,
      action: {
        kind: 'copy-and-open',
        url: definition.buildUrl(serverUrl),
        copy: { text: serverUrl, notice: 'Copied the Tape URL. In Claude, confirm Add custom connector. If the form is empty, paste it.' }
      }
    };
  }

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

export function buildAgentPromptMenu(prompt: string, containsFreshToken: boolean, origin: string): AgentPromptMenu {
  if (containsFreshToken) return { kind: 'copy-only' };
  return { kind: 'send', targets: TARGETS.map((target) => buildTarget(target, prompt, origin)) };
}
