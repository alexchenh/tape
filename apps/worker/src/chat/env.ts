import type { LanguageModel } from 'ai';
import type { Env } from '../platform.ts';
import type { Fetcher } from './research.ts';

export type ChatEnv = Env & {
  /** The Workers AI binding. Without it the chat cannot answer. */
  AI?: unknown;
  /** Exa's key. Without it the research tool says research is not set up. */
  EXA_API_KEY?: string;
  /** Tests only: a scripted model in place of Workers AI, and a stand-in for the research service. */
  CHAT_TEST_MODEL?: LanguageModel;
  CHAT_TEST_FETCH?: Fetcher;
};
