/**
 * The Workers AI models the chat offers. Effort levels are the ones each model's page lists, less Inkling's `minimal`, which the
 * provider sends as `low`. Prices are US dollars per million tokens from developers.cloudflare.com/workers-ai/platform/pricing,
 * used only to estimate what an answer cost.
 */
export const EFFORTS = ['none', 'low', 'medium', 'high', 'max'] as const;
export type Effort = (typeof EFFORTS)[number];

export type ChatModel = {
  id: string; label: string; efforts: Effort[]; defaultEffort: Effort;
  /** The model has no effort levels, only thinking on or off: `none` is off and `high` is on. */
  thinkingSwitch?: boolean;
  /** Takes pictures. */
  vision: boolean;
  price: { input: number; cached: number; output: number };
};

export const CHAT_MODELS: ChatModel[] = [
  { id: '@cf/deepseek-ai/deepseek-v4.1-flash-1214', label: 'DeepSeek V4.1 Flash', efforts: ['none', 'low', 'high', 'max'], defaultEffort: 'low', vision: true, price: { input: 0.3, cached: 0.006, output: 1.2 } },
  { id: '@cf/thinkingmachines/inkling-2-small', label: 'Inkling 2 Small', efforts: ['low', 'medium', 'high', 'max'], defaultEffort: 'low', vision: true, price: { input: 0.3, cached: 0.1, output: 1 } }
];

/** Writes the prompts an empty chat offers. It is cheap, and it is not offered in the chat itself. */
export const SUGGESTION_MODEL: ChatModel = { id: '@cf/zai-org/glm-4.7-flash', label: 'GLM 4.7 Flash', efforts: ['none', 'high'], defaultEffort: 'high', thinkingSwitch: true, vision: false, price: { input: 0.06, cached: 0.06, output: 0.4 } };

/** The one setting that picks the model when a person has not. */
export const DEFAULT_CHAT_MODEL = CHAT_MODELS[0].id;

export const chatModel = (id: unknown): ChatModel => CHAT_MODELS.find((model) => model.id === id) ?? CHAT_MODELS.find((model) => model.id === DEFAULT_CHAT_MODEL)!;

export const modelEffort = (model: ChatModel, wanted: unknown): Effort => model.efforts.find((effort) => effort === wanted) ?? model.defaultEffort;

/** How a model is told the effort. */
export const effortSettings = (model: ChatModel, effort: Effort) =>
  // The provider's types know only low, medium and high, and it passes `none` and `max` on as they are.
  model.thinkingSwitch ? { chatTemplateKwargs: { enable_thinking: effort !== 'none' } } : { reasoningEffort: effort as 'low' };

/** Thinking is written out of the same allowance as the answer, so more effort gets more room. */
export const maxOutputTokens = (effort: Effort) => effort === 'max' ? 16_000 : effort === 'high' ? 8_000 : 4_000;

/** `input` counts cached tokens too, as the model reports it. */
export function costUsd(model: ChatModel, usage: { input: number; cached: number; output: number }): number {
  return ((usage.input - usage.cached) * model.price.input + usage.cached * model.price.cached + usage.output * model.price.output) / 1_000_000;
}
