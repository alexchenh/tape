import type { Command } from './tape.ts';

/** Where a build adds its own commands. The public copy of Tape adds none. */
export const PRIVATE_COMMANDS: Record<string, Command> = {};
export const PRIVATE_FORMATTERS: Record<string, (data: any) => string> = {};
export const PRIVATE_HELP = '';
export const PRIVATE_VALUE_FLAGS: string[] = [];
export const PRIVATE_BOOL_FLAGS: string[] = [];
