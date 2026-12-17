// Audits the mouse cursor over everything clickable: every route and every open overlay, as an admin and as a member.
// It needs the app running with some events (`pnpm dashboard:build`, then `pnpm worker:dev`) and Google Chrome installed. The pages it visits are in audit-walk.ts.
//   pnpm audit:cursors [baseUrl]
// For each clickable element it reads the cursor that actually renders at its center, so a child, an override or a missing rule all show up.
// Exits 1 with a list of what is wrong. "Clickable" is any interactive tag or role, plus anything with a React onClick.
import type { Page } from 'playwright-core';
import { walk } from './audit-walk.ts';

const base = process.argv[2] || 'http://localhost:8787';

type Clickable = { kind: 'semantic' | 'text' | 'onClick'; tag: string; role: string; slot: string; label: string; disabled: boolean; cursor: string };
type Problem = Omit<Clickable, 'kind' | 'label'> & { kind: string; wants: string; where: Set<string>; labels: Set<string> };

/** Runs in the page. One record per clickable element: its kind and the cursor at its center. */
function collect(): Clickable[] {
  const SEMANTIC = 'button, a[href], [role=button], [role=menuitem], [role=menuitemcheckbox], [role=menuitemradio], [role=option], [role=tab], [role=switch], [role=checkbox], [role=radio], select, summary, input[type=checkbox], input[type=radio], input[type=submit], [data-slot=select-trigger]';
  const TEXT = 'input:not([type=checkbox]):not([type=radio]):not([type=submit]):not([type=hidden]), textarea';
  // Not clickable surfaces: the current breadcrumb, the wrapper Recharts puts a handler on (the chart is checked on its plot below), popup containers, and the input group that focuses its input.
  const SKIP = '[aria-current=page], .recharts-wrapper, [role=menu], [role=listbox], [role=group], [role=dialog], [role=alertdialog], [data-slot=input-group-addon]';
  const reactClick = (el: Element) => { const key = Object.keys(el).find((k) => k.startsWith('__reactProps$')); return !!(key && typeof (el as unknown as Record<string, { onClick?: unknown }>)[key]!.onClick === 'function'); };
  const seen = new Set<Element>(); const out: Clickable[] = [];
  const add = (el: Element, kind: Clickable['kind']) => {
    if (seen.has(el) || el.matches(SKIP)) return; seen.add(el);
    const rect = el.getBoundingClientRect(); if (rect.width < 2 || rect.height < 2) return;
    const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2; if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) return;
    const hit = document.elementFromPoint(x, y); if (!hit || !(el === hit || el.contains(hit))) return; // under something else
    const disabled = el.matches(':disabled') || el.getAttribute('aria-disabled') === 'true' || (el.hasAttribute('data-disabled') && el.getAttribute('data-disabled') !== 'false'); // cmdk writes data-disabled="false" on an enabled item
    const label = (el.getAttribute('aria-label') || el.textContent || el.getAttribute('placeholder') || '').trim().replace(/\s+/g, ' ').slice(0, 40);
    out.push({ kind, tag: el.tagName.toLowerCase(), role: el.getAttribute('role') || '', slot: el.getAttribute('data-slot') || '', label, disabled, cursor: getComputedStyle(hit).cursor });
  };
  document.querySelectorAll(SEMANTIC).forEach((el) => add(el, 'semantic'));
  document.querySelectorAll(TEXT).forEach((el) => add(el, 'text'));
  document.querySelectorAll('body *').forEach((el) => { if (!el.matches(SEMANTIC) && !el.matches(TEXT) && reactClick(el)) add(el, 'onClick'); });
  return out;
}
const wanted = (record: Clickable) => record.kind === 'text' ? ['text'] : record.disabled ? ['not-allowed', 'default', 'auto'] : ['pointer'];

const problems = new Map<string, Problem>(); let checked = 0;
async function audit(page: Page, where: string) {
  await page.waitForTimeout(350);
  for (const record of await page.evaluate(collect)) {
    checked++;
    if (wanted(record).includes(record.cursor)) continue;
    const key = [record.kind, record.tag, record.role, record.slot, record.disabled, record.cursor].join('|');
    const entry = problems.get(key) ?? { ...record, wants: wanted(record).join(' or '), where: new Set(), labels: new Set() };
    entry.where.add(where); if (entry.labels.size < 3) entry.labels.add(record.label);
    problems.set(key, entry);
  }
}
/** The cursor at a point on a drawn element, for a surface that is clickable as a whole (a chart plot). */
async function expectCursor(page: Page, selector: string, expected: string, where: string) {
  const box = await page.locator(selector).first().boundingBox().catch(() => null);
  if (!box) return;
  const cursor = await page.evaluate(([x, y]) => getComputedStyle(document.elementFromPoint(x!, y!)!).cursor, [box.x + box.width / 2, box.y + box.height / 2]);
  checked++;
  if (cursor !== expected) problems.set(where, { cursor, wants: expected, kind: 'surface', tag: selector, role: '', slot: '', disabled: false, labels: new Set(), where: new Set([where]) });
}
await walk({ base }, async (page, where, tag) => {
  await audit(page, where);
  if (tag === 'event page') await expectCursor(page, '.recharts-surface', 'pointer', where.replace('event page', 'event price chart'));
});

console.log(`checked ${checked} clickable elements`);
if (!problems.size) console.log('every clickable element shows the right cursor');
for (const p of [...problems.values()].sort((a, b) => b.where.size - a.where.size)) {
  console.log(`${p.cursor} where ${p.wants} is expected: ${p.kind} ${p.tag}${p.role ? `[${p.role}]` : ''}${p.slot ? ` (${p.slot})` : ''}${p.disabled ? ' disabled' : ''} ${[...p.labels].map((l) => JSON.stringify(l)).join(', ')} in ${[...p.where].slice(0, 4).join('; ')}`);
}
process.exit(problems.size ? 1 : 0);
