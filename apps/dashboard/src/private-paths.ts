/** The first path segment of each page a build adds. This copy adds none. */
export const EXTRA_PATHS: string[] = [];
/** Flags a build adds, for the audits to turn on. This copy adds none. */
export const EXTRA_FLAGS: string[] = [];
/** Settings tabs a build adds. This copy adds none. */
export const EXTRA_SETTINGS = [] as const;
/** Admin pages a build adds. This copy adds none. */
export const EXTRA_ADMIN = [] as const;
/** Old addresses of those pages. This copy has none. */
export const MOVED_PATHS: Record<string, string> = {};
/** Tabs a build adds to the event page's action card, by name, so the UI audits can open them. */
export const EXTRA_EVENT_TABS: string[] = [];
/** Tables a build adds, with made-up rows, for `pnpm audit:tables`. This copy adds none. */
export const EXTRA_TABLES: { path: string; answers?: Record<string, (real: object) => unknown>; shows?: string; open?: string }[] = [];
