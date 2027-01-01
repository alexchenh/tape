import type { ComponentType, ReactNode } from 'react';
import type { EventAction } from '@/components/event-actions';
import type { PriceMark } from '@/lib/price-marks';
import type { EXTRA_ADMIN, EXTRA_SETTINGS } from '@/private-paths';
/** Places where a build can add its own panels. This copy renders nothing. */
export function useEventActions(_props: { eventId: string; ticketType: string | null; onPlaced: () => void }): { actions: EventAction[]; pending: boolean } {
  return { actions: [], pending: false };
}

/** Rows a build adds to an event's book. This copy adds none. */
export function useBookRows<Row>(_eventId: string, rows: Row[], _snapshot: { observedAt: string; latest: boolean } | null): Row[] {
  return rows;
}

/** Prices a build draws across an event's chart. This copy adds none. */
export function useExtraPriceMarks(_eventId: string, _ticketType: string | null): PriceMark[] {
  return [];
}

/** A build's own cards about what you have on an event. */
export function EventActivity(_props: { eventId: string; live: boolean }) {
  return null;
}

/** A build's own cards for what the chat's tools read. This copy adds none. */
export function ChatExtraResults(_props: { results: Array<{ name: string; output: unknown }> }) {
  return null;
}

/** User-facing strings that mention features added by a build. This copy uses neutral wording. */
export const CHAT_COPY = {
  fullAccessDescription: 'Everything runs without a click, including deletes and admin actions.',
  fullAccessWarning: 'Changes run without a click, including deletes and admin actions.',
  outsideContent: 'This chat has outside content. Deletes need your approval.',
  moneyWarning: 'Double-check these details before confirming.',
  unknownMoneyOutcome: 'It may or may not have happened. Check before trying again.',
  acknowledgmentRequired: 'Tick the box to confirm before continuing.'
};

export const AGENT_CANNOT_MEMBER = 'Use admin tools.';
export const AGENT_CANNOT_ADMIN: string | null = null;
export const TOKEN_SCOPE_SUFFIX = '.';

/** What a confirmed change's result says beyond having run. This copy adds nothing. */
export function actionOutcome(_result: unknown): { badge: ReactNode; note: string | null; unclear: boolean } | null {
  return null;
}

export type WelcomeStep = {
  title: string;
  description: string;
  /** Shown between the description and the choices. */
  details: ReactNode;
  /** Where each answer goes, and what the button says once it is picked. */
  choices: Array<{ value: string; label: string; description: string; submit: string; href: string }>;
  defaultValue: string;
};

/** A step a build adds to the end of the welcome, after picking events. This copy adds none. */
export function useWelcomeStep(): { pending: boolean; step: WelcomeStep | null } {
  return { pending: false, step: null };
}

export type ExtraSetting = {
  /** Also listed in private-paths.ts. */
  section: (typeof EXTRA_SETTINGS)[number];
  label: string;
  /** Extra words search matches. */
  keywords?: string;
  /** Whether it has a tab for this person. */
  listed: boolean;
  element: ReactNode;
};

/** Settings tabs a build adds. This copy adds none. */
export function useExtraSettings(): ExtraSetting[] {
  return [];
}

export type ExtraPage = {
  /** The first path segment, also listed in private-paths.ts. */
  path: string;
  label: string;
  icon: ComponentType;
  /** The sidebar heading it sits under. */
  group: string;
  /** How many things are open there, shown beside its name. */
  count?: number;
  element: ReactNode;
};

/** Pages a build adds. This copy adds none. */
export function useExtraPages(): ExtraPage[] {
  return [];
}

/** Admin pages a build adds. This copy adds none. */
export const EXTRA_ADMIN_VIEWS: Array<{ section: (typeof EXTRA_ADMIN)[number]; label: string; element: (ready: boolean) => ReactNode }> = [];
