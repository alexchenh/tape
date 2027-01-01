// Checks that what a page shows while it loads is laid out like what arrives, on a desktop and on a phone, as an admin and as a member.
// Every request for data, and every part of the app that is downloaded later, is held back and let through one wave at a time.
// Each stage in between is measured against the finished page. It needs the app running with some events
// (`pnpm dashboard:build`, then `pnpm worker:dev`) and Google Chrome installed.
//   pnpm audit:loading [baseUrl] [folder for screenshots]
// What it checks:
//   title    where the finished page has its heading, a loading stage has the heading or a skeleton of it.
//   frame    the first card, table or message box starts where it will be, and each column of them is as wide as it will be.
//   pinned   what is pinned to the foot of the finished page (the chat's message box) is there from the start.
//   stray    nothing drawn while loading sticks out past the finished content.
// A page that turns out to be empty ("No tickets yet") cannot be foreseen, so its frames are not compared.
// Banners (alerts) come and go with the data, so they are hidden while measuring.
// Exits 1 with a list of what is wrong.
import { mkdirSync } from 'node:fs';
import { type Page, type Route } from 'playwright-core';
import { EXTRA_ADMIN, EXTRA_PATHS, SETTINGS_SECTIONS } from '../apps/dashboard/src/lib/router.ts';
import { DESKTOP, openBrowser, PHONE } from './audit-walk.ts';

const base = process.argv[2] || 'http://localhost:8787';
const shots = process.argv[3];
/** The least time after a wave is let through before the page is measured. */
const SETTLE_MS = 700;
const CLOSE = 8;
/** Pages a member is told do not exist. */
const ADMIN_ONLY: string[] = ['users', 'health', 'audit-log', 'data', ...EXTRA_ADMIN];

type Box = { x: number; y: number; w: number; h: number; field?: boolean };
type View = { title: Box | null; frames: Box[]; skeletons: Box[]; height: number; empty: boolean };

/** Runs in the page. The heading, the frames and the skeletons in the content area, as far as the first screen. */
function measure(): View {
  const content = document.querySelector('[data-slot=sidebar-inset] > header ~ div') ?? document.body;
  const shown = (el: Element) => {
    const box = el.getBoundingClientRect(), style = getComputedStyle(el);
    return box.width > 4 && box.height > 4 && box.top < innerHeight && style.visibility !== 'hidden' && !el.closest('.sr-only');
  };
  const boxOf = (el: Element) => { const { x, y, width, height } = el.getBoundingClientRect(); return { x: Math.round(x), y: Math.round(y), w: Math.round(width), h: Math.round(height), field: el.matches('[data-slot=input-group]') }; };
  const FRAME = '[data-slot=card], [data-slot=table-container], [data-slot=input-group]';
  const heading = [...content.querySelectorAll('h1')].find(shown);
  // The outermost only: what is inside a card moves with the data.
  const frames = [...content.querySelectorAll(FRAME)].filter((el) => !el.parentElement?.closest(FRAME) && shown(el));
  return {
    title: heading ? boxOf(heading) : null,
    frames: frames.map(boxOf),
    empty: !!frames[0]?.querySelector('[data-slot=empty]'),
    // One inside a frame is that frame's business, and may be scrolled out of sight.
    skeletons: [...content.querySelectorAll('[data-slot=skeleton]')].filter((el) => !el.parentElement?.closest(FRAME) && shown(el)).map(boxOf),
    height: innerHeight
  };
}

const near = (a: number, b: number) => Math.abs(a - b) <= CLOSE;

/** What is wrong with one loading stage, given how the page ends up. */
function compare(stage: View, done: View): string[] {
  const problems: string[] = [];
  const drawn = [...stage.frames, ...stage.skeletons];
  const said = (box: Box) => `x ${box.x}, y ${box.y}, ${box.w} wide`;
  if (done.title && !(stage.title && near(stage.title.x, done.title.x) && near(stage.title.y, done.title.y)) && !stage.skeletons.some((box) => near(box.x, done.title!.x) && near(box.y, done.title!.y)))
    problems.push(`title: ${stage.title ? `at ${said(stage.title)}, ends at ${said(done.title)}` : `none, ends at ${said(done.title)}`}`);
  const expected = done.empty ? [] : done.frames;
  const first = expected[0];
  if (first && !drawn.some((box) => near(box.x, first.x) && near(box.y, first.y))) problems.push(`frame: nothing starts where the first one will (${said(first)})`);
  for (const column of expected.filter((frame, index) => expected.findIndex((other) => near(other.x, frame.x) && near(other.w, frame.w)) === index))
    if (!drawn.some((box) => near(box.x, column.x) && near(box.w, column.w))) problems.push(`frame: no column at x ${column.x}, ${column.w} wide`);
  for (const pinned of done.frames.filter((frame) => frame.field && done.height - frame.y - frame.h < 48))
    if (!drawn.some((box) => near(box.x, pinned.x) && near(box.w, pinned.w) && Math.abs(box.y + box.h - pinned.y - pinned.h) <= CLOSE * 2)) problems.push(`pinned: missing at the foot (${said(pinned)})`);
  const finished = [...done.frames, ...(done.title ? [done.title] : [])];
  if (finished.length) {
    const left = Math.min(...finished.map((box) => box.x)), right = Math.max(...finished.map((box) => box.x + box.w));
    for (const box of drawn) if (box.x < left - CLOSE || box.x + box.w > right + CLOSE) problems.push(`stray: ${said(box)} leaves the content, x ${left} to ${right}`);
  }
  return problems;
}

/** Measures once the page has drawn something and stopped changing. A busy runner can take longer than SETTLE_MS to draw a wave. */
async function settled(page: Page, held: Route[]): Promise<View> {
  await page.waitForTimeout(SETTLE_MS);
  let view = await page.evaluate(measure);
  for (let tries = 0; tries < 20; tries++) {
    const waiting = held.length;
    await page.waitForTimeout(250);
    const next = await page.evaluate(measure);
    const still = held.length === waiting && JSON.stringify(next) === JSON.stringify(view);
    view = next;
    if (still && (view.title || view.frames.length || view.skeletons.length)) break;
  }
  return view;
}

/** Lets a held request through and waits for its answer, which on a busy runner takes longer than SETTLE_MS. Gives up after ten seconds. */
async function answer(route: Route) {
  const arrived = route.continue().then(async () => { await (await route.request().response())?.finished(); });
  await Promise.race([arrived.catch(() => {}), new Promise((done) => setTimeout(done, 10_000))]);
}

/** Opens `path` holding everything back, then lets it through a wave at a time. Returns a measurement of each stage, the last one finished. */
async function stages(page: Page, path: string, later: (url: URL) => boolean, name: string): Promise<View[]> {
  const held: Route[] = [];
  await page.route(later, (route) => { held.push(route); });
  await page.goto(base + path, { waitUntil: 'commit' });
  const views: View[] = [];
  for (let wave = 0; wave < 10; wave++) {
    views.push(await settled(page, held));
    if (shots && (wave === 0 || !held.length)) await page.screenshot({ path: `${shots}/${name}-${wave === 0 ? 'loading' : 'done'}.png` });
    if (!held.length) break;
    await Promise.all(held.splice(0).map(answer));
  }
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  return views;
}

if (shots) mkdirSync(shots, { recursive: true });
const browser = await openBrowser();
// The scripts the first page names are the app itself. Any other is a part fetched when it is needed.
let entry = '';
const later = (url: URL) => url.pathname.startsWith('/api/') && !url.pathname.startsWith('/api/dev/') || url.pathname.startsWith('/assets/') && url.pathname.endsWith('.js') && !entry.includes(url.pathname);
const found = new Map<string, string[]>();
let checked = 0;
for (const [device, options] of [['desktop', DESKTOP], ['phone', PHONE]] as const) {
  for (const role of ['admin', 'member']) {
    const page = await (await browser.newContext(options)).newPage();
    await page.addInitScript(() => { addEventListener('DOMContentLoaded', () => { const style = document.createElement('style'); style.textContent = '[data-slot=alert], div:has(> [data-slot=alert]):not(:has(> :not([data-slot=alert]))) { display: none !important; }'; document.head.append(style); }); });
    await page.goto(`${base}/api/dev/signin?as=${role}&next=/`);
    entry = await (await page.request.get(base + '/')).text();
    if (!/\/assets\/[^"]+\.js/.test(entry)) throw new Error('The signed-in page names no script. Run pnpm dashboard:build first.');
    const list = async <T,>(url: string, key: string) => ((await (await page.request.get(base + url)).json()) as Record<string, T[] | undefined>)[key] ?? [];
    // One you follow that has prices: its page has the most on it, and is the one most often opened from outside the app.
    const event = (await list<{ id: string; ended: boolean; tracking: boolean; observationId: string | null }>('/api/events?scope=all', 'events')).find((item) => item.tracking && !item.ended && item.observationId);
    const chat = (await list<{ id: string }>('/api/chat/conversations', 'conversations'))[0];
    const paths = ['/', '/events', '/alerts', '/chat', ...(chat ? ['/chat/' + chat.id] : []), ...(event ? ['/events/' + event.id] : []), ...EXTRA_PATHS.map((path) => '/' + path),
      ...SETTINGS_SECTIONS.filter((section) => role === 'admin' || !ADMIN_ONLY.includes(section)).map((section) => '/settings/' + section)];
    for (const path of paths) {
      const views = await stages(page, path, later, `${device}-${role}${path.replace(/\/[0-9a-f-]{20,}/, '/one').replaceAll('/', '-')}`);
      const done = views.at(-1)!;
      checked++;
      const problems = [...new Set(views.slice(0, -1).flatMap((view, index) => compare(view, done).map((problem) => `stage ${index + 1}: ${problem}`)))];
      if (problems.length) found.set(`${device} ${role} ${path.replace(/\/[0-9a-f-]{20,}/, '/:id')}`, problems);
    }
    await page.context().close();
  }
}
await browser.close();
console.log(`checked ${checked} pages`);
if (!found.size) console.log('every loading stage is laid out like the page it becomes');
else {
  for (const [where, problems] of found) console.log(`\n${where}\n` + problems.map((problem) => '  ' + problem).join('\n'));
  console.log(`\n${found.size} pages move when they load`);
  process.exit(1);
}
