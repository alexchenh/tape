// Audits the running app as an installed web app on an iPhone, as an admin and as a member. It needs the app running with some events
// (`pnpm dashboard:build`, then `pnpm worker:dev`) and Google Chrome installed. The pages it visits are in audit-walk.ts.
//   pnpm audit:phone [baseUrl]
// Chrome is not iOS Safari, so it does what iOS would: it reports a home indicator (only to a viewport with `viewport-fit=cover`)
// and applies the CSS written for iOS alone (`@supports (-webkit-touch-callout: none)`). What it checks:
//   indicator   nothing that stays put on screen (a fixed bar, a drawer, a page that does not scroll) is inside the home indicator's space.
//   backdrop    the backdrop behind a drawer, sheet or dialog still covers the screen after the page is scrolled.
//   top         a solid, full-width bar is pinned to the top, also after scrolling. Without one, iOS 26 blurs the top of an installed app.
//               This is WebKit's own rule, read at the top center. See https://github.com/rexdotsh/ios-pwa-top-blur
//   heading     the title of an open drawer, sheet or dialog has room under it, and starts at the same left edge as what is under it.
//               A confirmation (alert dialog) is centred on a phone on purpose, so only its room is checked.
// Exits 1 with a list of what is wrong. It does not replace a look at a real iPhone.
import type { CDPSession, Page } from 'playwright-core';
import { walk } from './audit-walk.ts';

const base = process.argv[2] || 'http://localhost:8787';
/** An iPhone 17 Pro, opened from the home screen: the screen less the status bar, and the home indicator at the bottom. */
const IPHONE = { viewport: { width: 402, height: 812 }, hasTouch: true, isMobile: true, deviceScaleFactor: 3 };
const INDICATOR = 34;

/** Runs in the page. Applies the rules that only iOS would. */
function applyIosRules() {
  const visit = (group: CSSStyleSheet | CSSGroupingRule) => {
    for (let index = group.cssRules.length - 1; index >= 0; index--) {
      const rule = group.cssRules[index]!;
      if (rule instanceof CSSSupportsRule && rule.conditionText.includes('-webkit-touch-callout')) {
        const text = rule.cssText.replace(/\(\s*-webkit-touch-callout\s*:\s*none\s*\)/, '(display: block)');
        group.deleteRule(index); group.insertRule(text, index);
      }
      const inner = group.cssRules[index] as CSSGroupingRule;
      if (inner.cssRules) visit(inner);
    }
  };
  for (const sheet of document.styleSheets) visit(sheet);
}

/** Runs in the page. */
function collect(indicator: number): string[] {
  const out: string[] = [];
  const name = (el: Element) => `${el.tagName.toLowerCase()}${el.getAttribute('data-slot') ? ` (${el.getAttribute('data-slot')})` : ''} ${JSON.stringify((el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 40))}`;
  const scrolls = document.documentElement.scrollHeight > innerHeight + 1;
  /** Whether an element stays where it is however far anything is scrolled. */
  const pinned = (el: Element) => {
    let fixed = false;
    for (let node: Element | null = el; node && node !== document.body; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (/auto|scroll/.test(style.overflowY) && node.scrollHeight > node.clientHeight + 1) return false;
      if (style.position === 'fixed') fixed = true;
    }
    return fixed || !scrolls;
  };
  for (const el of document.querySelectorAll('body *')) {
    const control = el.matches('button, a[href], input, textarea, select, [role=button], [role=tab], [role=menuitem], [role=option]');
    if (!control && ![...el.childNodes].some((node) => node.nodeType === 3 && node.textContent!.trim())) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2 || rect.top >= innerHeight || rect.bottom <= innerHeight - indicator + 0.5) continue;
    const hit = document.elementFromPoint(Math.min(Math.max(rect.x + rect.width / 2, 0), innerWidth - 1), Math.min(rect.y + rect.height / 2, innerHeight - 1));
    if (!hit || !(el === hit || el.contains(hit)) || !pinned(el)) continue;
    out.push(`indicator: ${name(el)} ends ${Math.round(rect.bottom - (innerHeight - indicator))}px inside the home indicator's space`);
  }
  const before = scrollY;
  // With a dialog or drawer open the bar is under its backdrop, which leaves the color iOS already has.
  if (!document.querySelector('[data-slot$="-overlay"]')) {
    const solid = (el: Element) => {
      const style = getComputedStyle(el);
      return (style.position === 'sticky' || style.position === 'fixed') && el.getBoundingClientRect().width >= 0.9 * (innerWidth - 8)
        && style.backgroundColor !== 'rgba(0, 0, 0, 0)' && !style.backgroundColor.endsWith('/ 0)') && style.backdropFilter === 'none';
    };
    // An open menu locks the page, so nobody can scroll it. A script still can, which would put the menu over the top.
    const locked = getComputedStyle(document.body).overflowY === 'hidden';
    for (const y of locked ? [0] : [0, 600]) {
      scrollTo(0, y);
      let el = document.elementFromPoint(innerWidth / 2, 4);
      while (el && !solid(el)) el = el.parentElement;
      if (!el || el === document.body || el === document.documentElement) out.push(`top: no solid bar is pinned to the top${scrollY ? ' once scrolled' : ''}, so iOS blurs what is there`);
    }
  }
  // A title hidden for screen readers only, as in the command palette, has no place on screen to check.
  for (const kind of ['drawer', 'sheet', 'dialog', 'alert-dialog']) {
    for (const popup of document.querySelectorAll(`[data-open][data-slot="${kind === 'drawer' ? 'drawer-popup' : kind + '-content'}"]`)) {
      const header = popup.querySelector(`[data-slot="${kind}-header"]`), title = popup.querySelector(`[data-slot="${kind}-title"]`);
      if (!header || !title || title.getBoundingClientRect().width < 2 || header.getBoundingClientRect().width < 2) continue;
      /** Where the words and controls inside an element really are: a centred title's box is as wide as a left one's. */
      const marks = (root: Element, skip?: Element) => {
        const found: DOMRect[] = [];
        for (const el of [root, ...root.querySelectorAll('*')]) {
          if (skip?.contains(el) || getComputedStyle(el).visibility === 'hidden') continue;
          // A box with a side border starts at its border, not at the words set in from it.
          if (el !== root && (el.matches('button, input, textarea, [role=tablist], [role=combobox], [role=checkbox], [role=radiogroup]') || parseFloat(getComputedStyle(el).borderLeftWidth) > 0)) found.push(el.getBoundingClientRect());
          for (const node of el.childNodes) {
            if (node.nodeType !== 3 || !node.textContent!.trim()) continue;
            const range = document.createRange(); range.selectNodeContents(node); found.push(...range.getClientRects());
          }
        }
        return found.filter((rect) => rect.width > 2 && rect.height > 2);
      };
      const heading = marks(header);
      if (!heading.length) continue;
      const bottom = Math.max(...heading.map((rect) => rect.bottom));
      // A close button sits beside the title, so only what starts under the title's words counts.
      const under = marks(popup, header).filter((rect) => rect.top >= bottom - 2);
      if (!under.length) continue;
      const room = Math.round(Math.min(...under.map((rect) => rect.top)) - bottom);
      if (room < 12) out.push(`heading: ${name(title)} has ${room}px under it, and needs 12`);
      const offset = Math.round(marks(title)[0]!.left - Math.min(...under.map((rect) => rect.left)));
      // An empty state is centred, so it has no left edge to line up with.
      if (kind !== 'alert-dialog' && !popup.querySelector('[data-slot=empty]') && Math.abs(offset) > 2) out.push(`heading: ${name(title)} starts ${offset}px from the left edge of what is under it`);
    }
  }
  // Every open modal brings its own backdrop, so fewer backdrops than modals means one opened without any.
  const modals = document.querySelectorAll('[data-open]:is([data-slot="dialog-content"], [data-slot="alert-dialog-content"], [data-slot="sheet-content"], [data-slot="drawer-popup"])');
  const backdrops = [...document.querySelectorAll('[data-slot$="-overlay"][data-open]')].filter((el) => el.getBoundingClientRect().width && getComputedStyle(el).backdropFilter !== 'none');
  if (backdrops.length < modals.length) out.push(`backdrop: ${modals.length} open dialog or drawer, ${backdrops.length} blurred backdrop behind`);
  scrollTo(0, 600);
  for (const el of document.querySelectorAll('[data-slot$="-overlay"]')) {
    const rect = el.getBoundingClientRect();
    if (rect.width && (rect.top > 0.5 || rect.bottom < innerHeight - 0.5)) out.push(`backdrop: ${el.getAttribute('data-slot')} covers only ${Math.round(Math.max(0, Math.min(rect.bottom, innerHeight) - Math.max(rect.top, 0)))} of ${innerHeight}px`);
  }
  scrollTo(0, before);
  return out;
}

const sessions = new WeakMap<Page, CDPSession>();
const problems = new Map<string, Set<string>>(); let checked = 0;
await walk({ base, device: IPHONE, trackEvent: true }, async (page, where) => {
  let session = sessions.get(page);
  if (!session) { session = await page.context().newCDPSession(page); sessions.set(page, session); }
  const covers = await page.evaluate(() => !!document.querySelector('meta[name=viewport]')?.getAttribute('content')?.includes('viewport-fit=cover'));
  await session.send('Emulation.setSafeAreaInsetsOverride', { insets: { bottom: covers ? INDICATOR : 0 } });
  await page.evaluate(applyIosRules);
  await page.waitForTimeout(600); // drawers and sheets slide in
  checked++;
  for (const problem of await page.evaluate(collect, INDICATOR)) problems.set(problem, (problems.get(problem) ?? new Set()).add(where));
});

console.log(`checked ${checked} views`);
if (!problems.size) console.log('nothing is under the home indicator, every backdrop covers the screen, and the top is solid');
for (const [problem, where] of problems) console.log(`${problem}, on ${[...where].slice(0, 3).join('; ')}${where.size > 3 ? ` and ${where.size - 3} more` : ''}`);
process.exit(problems.size ? 1 : 0);
