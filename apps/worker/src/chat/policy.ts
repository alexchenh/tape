/**
 * Which tool calls run without a click. Every list here is an allowlist written by hand: a tool that is on none of them,
 * including one added to the registry tomorrow, waits for the person. A tool's own `readOnlyHint` is never consulted.
 * Tools a build lists as `money` are on none of these lists, and only full access skips their click, in a conversation
 * with no outside content.
 */

export const CHAT_MODES = ['ask', 'auto', 'dangerously'] as const;
export type ChatMode = (typeof CHAT_MODES)[number];
/** For someone who has not chosen one. */
export const DEFAULT_CHAT_MODE: ChatMode = 'auto';

/** Only reads. Runs in every mode. */
const READ = [
  'list_events', 'search_events', 'get_order_book', 'get_history', 'get_schedule', 'list_alerts', 'list_notifications',
  'list_users', 'list_audit_log', 'get_coverage', 'list_tables', 'read_table',
  'show_price_chart', 'show_order_book', 'show_chart', 'research', 'load_skill'
];

/** Changes that are easy to undo. Run without a click in auto mode. */
const AUTO = ['join_event', 'take_snapshot', 'track_event', 'create_alert', 'update_alert', 'mark_notifications_read', 'set_collection_paused', 'save_memory'];

/** Easy to undo, but its text is read in every later chat. Words from outside could plant instructions there, so it waits once they are in. */
const CARRIES_OVER = ['save_memory'];

/** Harder to undo. Only full access (stored as `dangerously`) skips their click. */
const DANGEROUS = ['delete_alert', 'stop_tracking', 'archive_user', 'restore_user', 'rename_user', 'set_global_collection', 'set_event_schedule'];

/**
 * A preview card for a change that is waiting. `money` marks a high-stakes action with a shorter expiry.
 * `confirm` names the button, `warning` replaces the default warning, and `acknowledge` is a statement the person must tick before it can run.
 * A row marked `date` holds an ISO time, which the browser shows in the person's own zone.
 */
export type ProposalPreview = {
  title: string; money: boolean; rows: Array<{ label: string; value: string; date?: boolean }>;
  confirm?: string; warning?: string; acknowledge?: string;
};

export type Call = (tool: string, args: Record<string, unknown>) => Promise<{ status: number; body: unknown }>;

/** What a build's own tools add to the lists above, and how it describes the ones that wait. */
export type PrivateChatPolicy = {
  read: string[];
  auto: string[];
  dangerous: string[];
  /** High-stakes tools a build adds, gated separately with a shorter expiry and repeat check. */
  money: string[];
  /** Error codes returned by a build when a server error happened before any change was started. */
  neverRanCodes?: string[];
  /** For a read that also draws a card for the owner: what to tell the model, so it does not write the same rows out. */
  drawn?: Record<string, string>;
  /** Cuts a reply of this build's own down to what fits a conversation. */
  trim?(tool: string, body: unknown): unknown;
  /** Extra activity kinds a build adds to the prompt-suggestions instruction. */
  suggestionHint?: string;
  /** The same two things as below, for a conversation whose high-stakes actions run without a click. */
  unattended?: { instructions: string; descriptions: Record<string, string> };
  /** What the chat's model is told about these tools. Its approval is a click on a card, which the wording for other agents does not know. */
  instructions?: string;
  descriptions?: Record<string, string>;
  /**
   * Short sections about the person, to write their prompts from, and the ids of events they have extra activity on.
   * `read` returns a route's JSON, or null if it refused.
   */
  about?(read: (path: string) => Promise<unknown>): Promise<{ sections: string[]; events: string[] }>;
  /** A card for what a tool read, drawn without buttons, or null. `body` is the API reply as it came. */
  card?(tool: string, args: Record<string, unknown>, body: unknown): ProposalPreview | null;
  /**
   * Turns a proposal into the exact arguments to store and the card to show, or refuses it. Null means the tool needs nothing special.
   */
  prepare(tool: string, args: Record<string, unknown>, actionId: string, call: Call): Promise<{ args: Record<string, unknown>; preview: ProposalPreview } | { refused: string } | null>;
};

/**
 * `tainted` is true once a web page or an outside server has spoken in the conversation. Their text is in the history from
 * then on, and it could talk the model into a call. So from then on full access counts as auto: only changes that are easy to undo run.
 */
export function runsWithoutClick(tool: string, mode: ChatMode, tainted: boolean, extra: Pick<PrivateChatPolicy, 'read' | 'auto' | 'dangerous'>): boolean {
  if (READ.includes(tool) || extra.read.includes(tool)) return true;
  if (mode === 'ask' || (tainted && CARRIES_OVER.includes(tool))) return false;
  if (AUTO.includes(tool) || extra.auto.includes(tool)) return true;
  return mode === 'dangerously' && !tainted && (DANGEROUS.includes(tool) || extra.dangerous.includes(tool));
}

/**
 * Whether this conversation's high-stakes actions run without a click. They need full access, no outside content, and a
 * question that is new: an answer asked for again could repeat what the first one already did.
 */
export const ordersRunWithoutClick = (mode: ChatMode, tainted: boolean, repeat: boolean) => mode === 'dangerously' && !tainted && !repeat;
