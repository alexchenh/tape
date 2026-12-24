type Candidate = { active: boolean; ended: boolean; tracking: boolean; trackerCount: number; startsAt: string };

/** The events worth offering to someone new: live ones other people track, most followed first, then soonest. */
export function pickableEvents<T extends Candidate>(events: T[]): T[] {
  return events
    .filter((event) => event.active && !event.ended && !event.tracking && event.trackerCount > 0)
    .sort((a, b) => b.trackerCount - a.trackerCount || Date.parse(a.startsAt) - Date.parse(b.startsAt));
}
