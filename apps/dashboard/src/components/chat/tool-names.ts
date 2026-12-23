/** What each tool did, in words. The same names head the trace and the answer's details. */
const NAMES: Record<string, string> = {
  list_events: 'Read your events', get_order_book: 'Read an order book', get_history: 'Read price history', get_schedule: 'Read a schedule',
  list_alerts: 'Read your alerts', list_notifications: 'Read your notifications', show_price_chart: 'Drew a price chart', show_chart: 'Drew a chart', show_order_book: 'Showed an order book',
  load_skill: 'Loaded a skill', save_memory: 'Saved a memory'
};

export function toolName(name: string) {
  if (NAMES[name]) return NAMES[name];
  if (name.startsWith('mcp__')) return name.slice(5).replace('__', ': ').replaceAll('_', ' ');
  const words = name.replaceAll('_', ' ');
  return words[0].toUpperCase() + words.slice(1);
}
