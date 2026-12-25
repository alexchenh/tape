import { type OverviewEvent } from './overview';

export type Overview = { ticketTypes: string[]; events: OverviewEvent[] };

/** The signed-in person's tracked events with their price history: what the Overview and the ticker read. */
export const overviewQuery = (ticketType: string) => ({
  queryKey: ['overview', ticketType],
  queryFn: async () => {
    const response = await fetch('/api/overview' + (ticketType ? '?ticketType=' + encodeURIComponent(ticketType) : ''));
    if (!response.ok) throw new Error('Request failed (' + response.status + ')');
    return await response.json() as Overview;
  }
});
