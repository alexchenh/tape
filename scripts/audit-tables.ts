// Audits that no table scrolls sideways, at the widths people use, with long names in its rows. Scrollbars are hidden
// everywhere (DESIGN.md, Scrolling), so a table that is too wide looks cut off and nothing says there is more.
//   pnpm audit:tables [baseUrl]
// It needs the app running with some events (`pnpm dashboard:build`, then `pnpm worker:dev`) and Google Chrome installed.
// The rows are made up in the browser, so nothing is written. The data explorer is left out: a raw database table can have
// any number of columns.
import { openBrowser } from './audit-walk.ts';
import { EXTRA_TABLES } from '../apps/dashboard/src/lib/router.ts';

/** A page with a table. `answers` changes what the API says, by path; `shows` is text that proves the rows arrived. */
type Table = { path: string; answers?: Record<string, (real: any) => unknown>; shows?: string; open?: string };

const base = process.argv[2] || 'http://localhost:8787';
const WIDTHS = [390, 768, 1024, 1280, 1440];
const LONG = 'Dimitri Vegas & Like Mike';
const event = (id: number) => ({ id: 'long-' + id, title: LONG, venue: 'Brooklyn Army Terminal', city: 'New York', startsAt: '2027-02-27T03:00:00Z', ended: false });

const TABLES: Table[] = [
  { path: '/alerts', shows: LONG, answers: { '/api/alerts': () => ({ alerts: [0, 1].map((id) => ({ id: 'a' + id, side: 'ask', direction: 'below', priceCents: 1234500, ticketType: 'GA (Entry Anytime)', matched: id === 1, lastSentAt: new Date(Date.now() - 19 * 3600e3).toISOString(), event: event(id) })) }) } },
  { path: '/events', shows: LONG, answers: { '/api/events': (real) => ({ ...real, events: real.events.map((item: object) => ({ ...item, title: LONG, venue: 'Brooklyn Army Terminal' })) }) } },
  { path: '/events/demo-orchard', open: 'Snapshot history' },
  // Its own people: a fresh database has nobody to list.
  { path: '/settings/users', shows: LONG, answers: { '/api/admin/users': () => ({ users: [0, 1].map((id) => ({ id: 'u' + id, name: LONG, email: 'dimitri.vegas.and.like.mike@example.com', role: id ? 'member' : 'admin', emailVerified: true, createdAt: '2026-01-01T12:00:00Z', createdAtEstimated: false, archivedAt: null, avatarUrl: null, canImpersonate: id === 1 })) }) } },
  { path: '/settings/audit-log' },
  ...EXTRA_TABLES
];

const browser = await openBrowser();
const problems: string[] = []; let checked = 0;
for (const table of TABLES) {
  const page = await (await browser.newContext()).newPage();
  for (const [path, answer] of Object.entries(table.answers ?? {})) {
    await page.route((url) => url.pathname === path, async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      const real = await (await route.fetch()).json().catch(() => ({}));
      await route.fulfill({ json: answer(real) });
    });
  }
  for (const width of WIDTHS) {
    try {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${base}/api/dev/signin?as=admin&next=${table.path}`);
      if (table.open) await page.getByRole('button', { name: new RegExp('^' + table.open) }).click();
      await page.locator('[data-slot=table-container] tbody tr').first().waitFor();
      if (table.shows) await page.getByText(table.shows).first().waitFor({ state: 'attached' }); // a phone may fold the column it is in
      await page.waitForTimeout(300);
      const over = await page.locator('[data-slot=table-container]').evaluateAll((all) => Math.max(...all.map((el) => el.scrollWidth - el.clientWidth)));
      checked++;
      if (over > 1) problems.push(`${table.path} at ${width}px: the table is ${over}px wider than its place`);
    } catch (error) {
      const words = (await page.locator('main').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 300);
      problems.push(`${table.path} at ${width}px: ${(error as Error).message.split('\n')[0]}. The page reads: ${words}`);
    }
  }
  await page.context().close();
}
await browser.close();

console.log(`checked ${checked} tables`);
if (!problems.length) console.log('no table scrolls sideways');
for (const problem of problems) console.log(problem);
process.exit(problems.length ? 1 : 0);
