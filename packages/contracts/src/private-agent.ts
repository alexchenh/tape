import type { AnyTool } from './agent.ts';

/** Where a build adds its own tools. The public copy of Tape adds none. */
export const PRIVATE_TOOLS: AnyTool[] = [];
export const PRIVATE_ADMIN_TOOLS: AnyTool[] = [];
export const PRIVATE_ERROR_MESSAGES: Record<string, string> = {};
export const PRIVATE_INSTRUCTIONS = '';
