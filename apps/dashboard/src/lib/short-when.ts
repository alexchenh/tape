/** A start time for a compact row: "Wed, Dec 30 · 8:00 PM", with the year only when it is not this one. */
export function shortWhen(value: string, now = new Date()): string {
  const date = new Date(value);
  const day = date.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', year: date.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
  return `${day} · ${date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
}

/** The line under an event's name in a list: "Refuge · Dec 30, 2026". */
export const whereWhen = (venue: string, startsAt: string) => `${venue} · ${new Date(startsAt).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })}`;
