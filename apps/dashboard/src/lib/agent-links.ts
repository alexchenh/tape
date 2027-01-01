export const MAX_AGENT_URL_LENGTH = 8_000;

export type AgentPromptTargetId = 'claude' | 'chatgpt' | 'grok' | 'gemini';
export type AgentPromptTargetKind = 'Web';

export type AgentPromptTarget = {
  id: AgentPromptTargetId;
  name: string;
  kind: AgentPromptTargetKind;
  action:
    | { kind: 'open'; url: string }
    | { kind: 'copy' }
    | { kind: 'copy-and-open'; url: string; copy: { text: string; notice: string } };
};

export type AgentPromptMenu =
  | { kind: 'copy-only' }
  | { kind: 'send'; targets: AgentPromptTarget[] };

type PrefillTarget = {
  kind: 'prefill';
  id: Exclude<AgentPromptTargetId, 'claude' | 'gemini'>;
  name: string;
  targetKind: AgentPromptTargetKind;
  buildUrl: (prompt: string) => string;
};

/** For an app that adds a server from its own settings, not from a chat: copy the server URL and open that screen. */
type ConnectorTarget = {
  kind: 'connector';
  id: 'claude' | 'gemini';
  name: string;
  targetKind: 'Web';
  notice: string;
  buildUrl: (serverUrl: string) => string;
};

type AgentPromptTargetDefinition = PrefillTarget | ConnectorTarget;

const TARGETS: AgentPromptTargetDefinition[] = [
  {
    kind: 'connector',
    id: 'claude',
    name: 'Claude',
    targetKind: 'Web',
    // Documented install link, which fills in the form: https://claude.com/docs/connectors/building/directory-vs-custom
    notice: 'Copied the Tape URL. In Claude, confirm Add custom connector. If the form is empty, paste it.',
    buildUrl: (serverUrl) => 'https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=Tape&connectorUrl=' + encodeURIComponent(serverUrl)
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
    kind: 'connector',
    id: 'gemini',
    name: 'Gemini',
    targetKind: 'Web',
    notice: 'Copied the Tape URL. In Gemini, open Connected Apps, add a custom app and paste it.',
    // Gemini has no link that fills in the form or a prompt. This is the Connected Apps link from https://support.google.com/gemini/answer/17209137
    buildUrl: () => 'https://gemini.google.com/apps'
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
        copy: { text: serverUrl, notice: definition.notice }
      }
    };
  }

  const url = definition.buildUrl(prompt);
  return {
    id: definition.id,
    name: definition.name,
    kind: definition.targetKind,
    action: url.length > MAX_AGENT_URL_LENGTH ? { kind: 'copy' } : { kind: 'open', url }
  };
}

export function buildAgentPromptMenu(prompt: string, containsFreshToken: boolean, origin: string): AgentPromptMenu {
  if (containsFreshToken) return { kind: 'copy-only' };
  return { kind: 'send', targets: TARGETS.map((target) => buildTarget(target, prompt, origin)) };
}
