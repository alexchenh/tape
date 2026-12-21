// Visits every route and open overlay of the running app, as an admin and as a member, and hands each view to `audit(page, where, tag)`.
// Shared by the audits (`pnpm audit:cursors`, `pnpm audit:forms`) so they cover the same places. It needs the app running with some events
// (`pnpm dashboard:build`, then `pnpm worker:dev`) and Google Chrome installed.
//   tag marks a view an audit may add its own check to: 'event page', 'add alert dialog'.
// `trackEvent` makes the member and the admin track the event they are shown first, so the event page has its tracking-only parts (the alerts form).
import { chromium, type BrowserContextOptions, type Page } from 'playwright-core';

export const DESKTOP: BrowserContextOptions = { viewport: { width: 1280, height: 900 } };
/** A phone: a narrow touch screen, so `pointer-coarse` and the small-screen breakpoints apply. */
export const PHONE: BrowserContextOptions = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 3 };

/** Called once per view. `tag` marks a view an audit may add its own check to. */
export type Audit = (page: Page, where: string, tag?: string) => Promise<void>;
type EventRow = { id: string; tracking: boolean; ended: boolean };

const dismiss = async (page: Page) => { await page.keyboard.press('Escape'); await page.waitForTimeout(250); };

export async function walk({ base, device = DESKTOP, trackEvent = false }: { base: string; device?: BrowserContextOptions; trackEvent?: boolean }, audit: Audit) {
  const browser = await chromium.launch({ channel: 'chrome' });
  for (const role of ['admin', 'member']) {
    const page = await (await browser.newContext(device)).newPage();
    const go = async (path: string) => { await page.goto(`${base}/api/dev/signin?as=${role}&next=${path}`); await page.waitForTimeout(1000); };
    const at = (name: string) => `${role}: ${name}`;
    await go('/');
    const events = ((await (await page.request.get(`${base}/api/events?scope=all`)).json()) as { events?: EventRow[] }).events ?? [];
    const event = events.find((item) => item.tracking && !item.ended) ?? events.find((item) => !item.ended) ?? events[0];
    if (trackEvent && event && !event.tracking && !event.ended) await page.request.post(`${base}/api/events/${event.id}/tracking`, { headers: { origin: base } });

    await audit(page, at('overview'));
    // The optional filters sit behind the Filters menu: audit the open menu, then every field it adds to the row.
    const filtersMenu = page.getByRole('button', { name: /^Filters/ });
    if (await filtersMenu.count()) {
      await filtersMenu.click(); await audit(page, at('overview filters menu'));
      for (const name of ['Cities', 'Venues', 'Events shown']) { const item = page.getByRole('menuitemcheckbox', { name }); if (await item.count()) await item.click(); }
      await dismiss(page); await audit(page, at('overview with every filter'));
      await filtersMenu.click(); await page.getByRole('menuitem', { name: 'Clear filters' }).click(); await dismiss(page);
    }
    await page.keyboard.press('Control+k'); await audit(page, at('command palette')); await dismiss(page);
    const account = page.locator('[data-sidebar=footer] button, [data-slot=sidebar-footer] button').first();
    if (await account.count()) { await account.click(); await audit(page, at('sidebar account menu')); await dismiss(page); }

    await go('/events'); await audit(page, at('events'));
    const filter = page.getByRole('combobox').first();
    if (await filter.count()) { await filter.click(); await audit(page, at('events filter open')); await dismiss(page); }
    const rowMenu = page.locator('[aria-label^="More actions for"]').first();
    if (await rowMenu.count()) { await rowMenu.click(); await audit(page, at('events row menu open')); await page.getByRole('menuitem', { name: 'Stop tracking' }).click(); await audit(page, at('events row stop dialog')); await dismiss(page); }
    await go('/events?track=1'); await audit(page, at('add event'));
    await go('/alerts'); await audit(page, at('alerts'));
    const alertFilter = page.getByRole('combobox').first();
    if (await alertFilter.count()) { await alertFilter.click(); await audit(page, at('alerts filter open')); await dismiss(page); }
    const addAlert = page.getByRole('button', { name: 'Add alert' }).first();
    if (await addAlert.count()) {
      await addAlert.click(); await audit(page, at('add alert dialog'), 'add alert dialog');
      const picker = page.getByRole('combobox', { name: 'Event' });
      if (await picker.count()) { await picker.click(); await audit(page, at('add alert event picker open')); await dismiss(page); }
      await dismiss(page);
    }
    const editAlert = page.locator('[aria-label^="Edit alert"]').first();
    if (await editAlert.count()) { await editAlert.click(); await audit(page, at('edit alert dialog')); await dismiss(page); }
    const deleteAlert = page.locator('[aria-label^="Delete alert"]').first();
    if (await deleteAlert.count()) { await deleteAlert.click(); await audit(page, at('delete alert dialog')); await dismiss(page); }

    if (event) {
      await go('/events/' + event.id); await audit(page, at('event page'), 'event page');
      const menu = page.locator('[aria-label="More actions"]');
      if (await menu.count()) { await menu.click(); await audit(page, at('event menu open')); const stop = page.getByRole('menuitem', { name: 'Stop tracking' }); if (await stop.count()) { await stop.click(); await audit(page, at('event stop dialog')); } await dismiss(page); }
      const ticket = page.locator('#ticket-type');
      if (await ticket.count()) { await ticket.click(); await audit(page, at('ticket type open')); await dismiss(page); }
      const trackers = page.locator('[aria-label^="Everyone tracking"]').first();
      if (await trackers.count()) { await trackers.hover(); await audit(page, at('trackers popover')); await page.mouse.move(2, 2); }
      await go('/e/' + event.id); await audit(page, at('shared preview'));
    }
    const feedback = page.getByRole('button', { name: /feedback/i }).first();
    if (await feedback.count()) { await feedback.click(); await audit(page, at('feedback dialog')); await dismiss(page); }
    await go('/account'); await audit(page, at('account'));
    for (const section of ['appearance', 'collection', 'agent-access', 'crowdvolt']) { await go('/settings/' + section); await audit(page, at('settings ' + section)); }
    await go('/audit'); await audit(page, at('audit'));
    const entry = page.locator('tbody tr').first();
    if (await entry.count()) { await entry.click(); await audit(page, at('audit entry')); await dismiss(page); }
    await go('/admin/users'); await audit(page, at('users'));
    await page.close();
  }
  await browser.close();
}
