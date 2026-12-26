// Visits every route and open overlay of the running app, as an admin and as a member, and hands each view to `audit(page, where, tag)`.
// Shared by the audits (`pnpm audit:cursors`, `pnpm audit:forms`) so they cover the same places. It needs the app running with some events
// (`pnpm dashboard:build`, then `pnpm worker:dev`) and Google Chrome installed.
//   tag marks a view an audit may add its own check to: 'event page', 'add alert dialog'.
// `trackEvent` makes the member and the admin track the event they are shown first, so the event page has its tracking-only parts (the alerts form).
import { chromium, type BrowserContextOptions, type Page } from 'playwright-core';
import { EXTRA_EVENT_TABS, EXTRA_PATHS, SETTINGS_SECTIONS } from '../apps/dashboard/src/lib/router.ts';

/** Google Chrome, unless AUDIT_BROWSER says otherwise: CI uses `chromium`, as Chrome has no build for its ARM runners. */
export const openBrowser = () => chromium.launch({ channel: process.env.AUDIT_BROWSER || 'chrome' });

export const DESKTOP: BrowserContextOptions = { viewport: { width: 1280, height: 900 } };
/** A phone: a narrow touch screen, so `pointer-coarse` and the small-screen breakpoints apply. */
export const PHONE: BrowserContextOptions = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 3 };

/** Called once per view. `tag` marks a view an audit may add its own check to. */
export type Audit = (page: Page, where: string, tag?: string) => Promise<void>;
type EventRow = { id: string; tracking: boolean; ended: boolean };

const dismiss = async (page: Page) => { await page.keyboard.press('Escape'); await page.waitForTimeout(250); };

/** A menu whose trigger lost its ref mounts in the page corner, invisible, and still passes every other check. */
async function anchored(page: Page, where: string) {
  await page.waitForTimeout(400);
  const shown = await page.getByRole('menu').first().evaluate((menu) => { const box = menu.getBoundingClientRect(); return (box.x > 0 || box.y > 0) && getComputedStyle(menu.parentElement!).opacity !== '0'; });
  if (!shown) throw new Error(`${where}: the menu opened without an anchor, so nobody can see it`);
}

export async function walk({ base, device = DESKTOP, trackEvent = false }: { base: string; device?: BrowserContextOptions; trackEvent?: boolean }, audit: Audit) {
  const browser = await openBrowser();
  for (const role of ['admin', 'member']) {
    const page = await (await browser.newContext(device)).newPage();
    // A page still loading is not the view yet: its message box is disabled and its rows are placeholders about to be replaced.
    // The wait gives up quietly, as a placeholder that never leaves is the loading audit's to report.
    const loaded = () => page.waitForFunction(() => ![...document.querySelectorAll('[data-slot=skeleton]')].some((el) => el.checkVisibility()), null, { timeout: 15_000 }).catch(() => {});
    const go = async (path: string) => { await page.goto(`${base}/api/dev/signin?as=${role}&next=${path}`); await page.waitForTimeout(1000); await loaded(); };
    const at = (name: string) => `${role}: ${name}`;
    await go('/');
    const events = ((await (await page.request.get(`${base}/api/events?scope=all`)).json()) as { events?: EventRow[] }).events ?? [];
    const event = events.find((item) => item.tracking && !item.ended) ?? events.find((item) => !item.ended) ?? events[0];
    if (trackEvent && event && !event.tracking && !event.ended) await page.request.post(`${base}/api/events/${event.id}/tracking`, { headers: { origin: base } });

    await audit(page, at('overview'));
    // A phone picks the charted events in a drawer, which the full screen chart offers too, over its own dialog.
    const chooseEvents = page.getByRole('button', { name: /^Choose events,/ });
    const pickEvents = async (name: string) => { if (await chooseEvents.count()) { await chooseEvents.click(); await audit(page, at(name)); await dismiss(page); } };
    await pickEvents('choose events drawer');
    const fullScreen = page.getByRole('button', { name: 'Full screen', exact: true });
    if (await fullScreen.count()) { await fullScreen.click(); await audit(page, at('full screen chart')); await pickEvents('choose events over the full screen chart'); await dismiss(page); }
    // The optional filters sit behind the Filters menu: audit the open menu, then every field it adds to the row.
    const filtersMenu = page.getByRole('button', { name: /^Filters/ });
    if (await filtersMenu.count()) {
      await filtersMenu.click(); await audit(page, at('overview filters menu'));
      for (const name of ['Cities', 'Venues', 'Events shown']) { const item = page.getByRole('menuitemcheckbox', { name }); if (await item.count()) await item.click(); }
      await dismiss(page); await audit(page, at('overview with every filter'));
      await filtersMenu.click(); await page.getByRole('menuitem', { name: 'Clear filters' }).click(); await dismiss(page);
    }
    await page.keyboard.press('Control+k'); await audit(page, at('command palette')); await dismiss(page);
    const account = page.getByRole('button', { name: 'Account menu' }).first();
    if (await account.count()) { await account.click(); await audit(page, at('account menu')); await dismiss(page); }

    await go('/events'); await audit(page, at('events'));
    const filter = page.getByRole('combobox').first();
    if (await filter.count()) { await filter.click(); await audit(page, at('events filter open')); await dismiss(page); }
    const rowMenu = page.locator('[aria-label^="More actions for"]').first();
    if (await rowMenu.count()) { await rowMenu.click(); await audit(page, at('events row menu open')); await page.getByRole('menuitem', { name: 'Stop tracking' }).click(); await audit(page, at('events row stop dialog')); await dismiss(page); }
    await go('/events?track=1'); await audit(page, at('add event'));
    await go('/welcome'); await audit(page, at('welcome events'));
    await go('/welcome/setup'); await audit(page, at('welcome setup'));
    await go('/welcome/name?preview=1'); await audit(page, at('welcome name preview'));
    await go('/alerts'); await audit(page, at('alerts'));
    // Chat is behind a flag, so it is audited only where the flag is on for these accounts.
    await go('/chat');
    if (await page.getByRole('textbox', { name: 'Message' }).count()) {
      await audit(page, at('chat'));
      for (const name of [/^Permission mode/, /^Model:/]) { await page.getByRole('button', { name }).click(); await anchored(page, at('chat menu ' + name.source)); await audit(page, at('chat menu ' + name.source)); await dismiss(page); }
      await page.getByRole('button', { name: 'History', exact: true }).click(); await audit(page, at('chat history')); await dismiss(page);
      await page.getByRole('button', { name: 'Customize', exact: true }).click();
      for (const tab of ['Instructions', 'Memory', 'Skills', 'Servers']) { await page.getByRole('tab', { name: tab }).click(); await page.waitForTimeout(250); await audit(page, at('chat ' + tab.toLowerCase())); }
      await dismiss(page);
    }
    for (const path of EXTRA_PATHS) { await go('/' + path); await audit(page, at(path)); }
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
      const listed = page.locator('[role=button][aria-label^="Edit alert"]').first();
      if (await listed.count()) { await listed.click(); await audit(page, at('event edit alert dialog'), 'event edit alert'); await dismiss(page); }
      for (const name of [...EXTRA_EVENT_TABS, 'Alert']) { const tab = page.getByRole('tab', { name, exact: true }); if (await tab.count()) { await tab.click(); await audit(page, at('event ' + name.toLowerCase() + ' tab'), 'event ' + name.toLowerCase()); } }
      const snapshots = page.getByRole('button', { name: /^Snapshot history/ });
      if (await snapshots.count()) { await snapshots.click(); await audit(page, at('snapshot history open'), 'snapshot history'); }
      // The first action of the bar.
      const bar = page.locator('[data-bottom-bar] button').first();
      if (page.viewportSize()!.width < 768 && await bar.count()) { await bar.click(); await audit(page, at('event action drawer'), 'event drawer'); await dismiss(page); }
      if (await menu.count()) { await menu.click(); await page.getByRole('menuitem', { name: 'Collection schedule' }).click(); await audit(page, at('collection schedule sheet'), 'collection schedule'); await dismiss(page); }
      const trackers = page.locator('[aria-label^="Everyone tracking"]').first();
      if (await trackers.count()) { await trackers.hover(); await audit(page, at('trackers popover')); await page.mouse.move(2, 2); }
      await go('/e/' + event.id); await audit(page, at('shared preview'));
    }
    const feedback = page.getByRole('button', { name: /feedback/i }).first();
    if (await feedback.count()) { await feedback.click(); await audit(page, at('feedback dialog')); await dismiss(page); }
    for (const section of SETTINGS_SECTIONS.filter((item) => item !== 'users' && item !== 'audit-log' && item !== 'data')) { await go('/settings/' + section); await audit(page, at('settings ' + section)); }
    await go('/settings/audit-log'); await audit(page, at('audit'));
    const entry = page.locator('tbody tr').first();
    if (await entry.count()) { await entry.click(); await audit(page, at('audit entry')); await dismiss(page); }
    await go('/settings/users'); await audit(page, at('users'));
    await go('/settings/data'); await audit(page, at('data'));
    const record = page.locator('tbody tr').first();
    if (await record.count()) { await record.click({ position: { x: 4, y: 4 } }); await audit(page, at('data row sheet')); await dismiss(page); }
    await page.close();
  }
  await browser.close();
}
