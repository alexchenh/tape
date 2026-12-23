// Audits every form field in the running app, on a desktop and on a phone, as an admin and as a member. It needs the app running with some events
// (`pnpm dashboard:build`, then `pnpm worker:dev`) and Google Chrome installed. It makes both users track the event it shows first, so the alerts form is there.
//   pnpm audit:forms [baseUrl]
// Fields are text inputs, textareas, input groups and select triggers. What it checks, from each field as it renders:
//   name        a visible field has an accessible name (a label, aria-label or aria-labelledby).
//   size        every field of one size (default or sm) has the same height, corner radius and border. The most common value is the standard, so one odd field stands out.
//               A textarea, or a group around one, is as tall as it needs to be, a focused or invalid field shows its ring color on purpose, and the command palette is its own component.
//   font        a field you type in, and the addon inside an input group, has 16px text on a phone (a smaller text input makes iOS Safari zoom the page on focus) and 14px on a desktop. A select trigger is a button, so it is 14px everywhere, like the buttons beside it.
//   target      a field is at least 24px tall (WCAG 2.2 target size, level AA).
//   autofill    a text input that can be typed in says what it is with an explicit `autocomplete`, "off" for a search box or an id, so the browser does not guess.
//   invalid     a field marked aria-invalid points at the message that explains it (aria-describedby).
// Exits 1 with a list of what is wrong.
import type { BrowserContextOptions, Page } from 'playwright-core';
import { walk, DESKTOP, PHONE } from './audit-walk.ts';

const base = process.argv[2] || 'http://localhost:8787';

type Field = {
  addon: boolean; command: boolean; focused: boolean; ownInvalid: boolean; tag: string; slot: string; type: string; size: 'sm' | 'default'; inGroup: boolean; control: boolean;
  name: string; named: boolean; multiline: boolean; h: number; radius: string; border: string; font: string; readonly: boolean; disabled: boolean; autocomplete: string | null; invalid: boolean; described: boolean;
};
type Observed = Field & { device: string; where: string };
type Problem = { rule: string; device: string; field: string; detail: string; where: Set<string> };

/** Runs in the page. One record per visible field, with everything the checks need. */
function collect(): Field[] {
  const FIELD = 'input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=file]):not([type=submit]), textarea, [data-slot=select-trigger], [data-slot=input-group], [data-slot=input-group-addon]';
  const text = (id: string | null | undefined) => id ? (document.getElementById(id)?.textContent ?? '').trim() : '';
  const nameOf = (el: Element) => (el.getAttribute('aria-label') || el.getAttribute('aria-labelledby')?.split(' ').map(text).join(' ') || (el.id && document.querySelector(`label[for="${CSS.escape(el.id)}"]`)?.textContent) || el.closest('label')?.textContent || '').trim();
  const out: Field[] = [];
  for (const el of document.querySelectorAll(FIELD)) {
    if (el.closest('[aria-hidden=true]')) continue;
    const rect = el.getBoundingClientRect(); if (rect.width < 2 || rect.height < 2) continue; // Base UI's hidden select input, for one
    const slot = el.getAttribute('data-slot') ?? '';
    const addon = slot === 'input-group-addon';
    const style = getComputedStyle(el);
    const inGroup = !!el.parentElement?.closest('[data-slot=input-group]') && slot !== 'input-group' && !addon;
    const control = slot !== 'input-group';
    const described = (el.getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean).some((id) => text(id));
    out.push({
      addon, command: !!el.closest('[data-slot=command]'), focused: el.matches(':focus-within'), ownInvalid: el.getAttribute('aria-invalid') === 'true',
      tag: el.tagName.toLowerCase(), slot, type: el.getAttribute('type') ?? '', size: el.getAttribute('data-size') === 'sm' ? 'sm' : 'default', inGroup, control,
      name: nameOf(el) || (el.getAttribute('placeholder') ?? ''), named: !!nameOf(el),
      multiline: el.tagName === 'TEXTAREA' || (slot === 'input-group' && !!el.querySelector('textarea')),
      h: Math.round(rect.height * 10) / 10, radius: style.borderTopLeftRadius, border: style.borderTopWidth + ' ' + style.borderTopColor, font: style.fontSize,
      readonly: el.hasAttribute('readonly'), disabled: el.matches(':disabled'), autocomplete: el.getAttribute('autocomplete'), invalid: el.getAttribute('aria-invalid') === 'true' || (slot === 'input-group' && !!el.querySelector('[aria-invalid=true]')), described
    });
  }
  return out;
}

const records: Observed[] = [];
async function audit(device: string, page: Page, where: string) {
  await page.waitForTimeout(350);
  for (const record of await page.evaluate(collect)) records.push({ ...record, device, where });
}

const mode = <T>(values: T[]) => { const counts = new Map<T, number>(); for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1); return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0]; };
const TEXT_TYPES = new Set(['', 'text', 'email', 'url', 'tel', 'search', 'password', 'number']);

for (const [device, config] of [['desktop', DESKTOP], ['phone', PHONE]] as [string, BrowserContextOptions][]) {
  await walk({ base, device: config, trackEvent: true }, async (page, where, tag) => {
    await audit(device, page, where);
    if (tag === 'event page') {
      // The alerts form with a bad amount, so the invalid state is on screen.
      const add = page.getByRole('button', { name: 'Add alert' });
      if (await add.count()) { await add.click(); await audit(device, page, where + ', invalid amount'); }
    }
    if (tag === 'add alert dialog') {
      // The Add alert dialog with an event chosen and a bad amount, so the invalid state is on screen.
      const picker = page.getByRole('combobox', { name: 'Event' });
      if (await picker.count()) { await picker.click(); await page.getByRole('option').first().click(); await page.waitForTimeout(500); }
      await page.locator('#alert-price').fill('abc');
      await page.getByRole('dialog').getByRole('button', { name: 'Add alert' }).click();
      await audit(device, page, where + ', invalid amount');
    }
  });
}

const problems = new Map<string, Problem>(); let checked = 0;
const flag = (rule: string, record: Observed, detail: string) => {
  const key = [rule, record.device, record.slot || record.tag, record.name, detail].join('|');
  const entry = problems.get(key) ?? { rule, device: record.device, field: `${record.slot || record.tag}${record.type ? `[${record.type}]` : ''} ${JSON.stringify(record.name)}`, detail, where: new Set() };
  entry.where.add(record.where); problems.set(key, entry);
};
for (const device of ['desktop', 'phone']) {
  const here = records.filter((record) => record.device === device);
  const standard: { [size: string]: { h: number | undefined; radius: string | undefined; border: string | undefined } } = {};
  for (const size of ['default', 'sm']) {
    const same = here.filter((record) => !record.addon && !record.command && !record.focused && !record.invalid && record.tag !== 'textarea' && (record.control && !record.inGroup || record.slot === 'input-group')).filter((record) => record.size === size);
    standard[size] = { h: mode(same.map((r) => r.h)), radius: mode(same.map((r) => r.radius)), border: mode(same.map((r) => r.border)) };
  }
  const typingFont = device === 'phone' ? '16px' : '14px';
  for (const record of here) {
    checked++;
    const fieldLike = !record.addon && (record.slot === 'input-group' || (record.control && !record.inGroup));
    if (record.control && !record.addon && !record.named) flag('name', record, 'has no label or aria-label');
    if (fieldLike) {
      const want = standard[record.size]!;
      if (!record.command) {
        if (record.h !== want.h && !record.multiline) flag('size', record, `is ${record.h}px tall, the standard is ${want.h}px`);
        if (record.radius !== want.radius) flag('size', record, `has corner radius ${record.radius}, the standard is ${want.radius}`);
        if (record.border !== want.border && !record.focused && !record.invalid) flag('size', record, `has border ${record.border}, the standard is ${want.border}`);
      }
      if (record.h < 24) flag('target', record, `is ${record.h}px tall, under 24px`);
    }
    const font = record.slot === 'select-trigger' ? '14px' : typingFont;
    if ((record.control || record.addon) && record.font !== font) flag('font', record, `has ${record.font} text, expected ${font} on a ${device}`);
    if (record.tag === 'input' && TEXT_TYPES.has(record.type) && !record.readonly && !record.disabled && record.autocomplete === null) flag('autofill', record, 'has no autocomplete attribute');
    if (record.ownInvalid && !record.described) flag('invalid', record, 'is invalid but nothing it is described by has text');
  }
}

console.log(`checked ${checked} fields`);
if (!problems.size) console.log('every form field is consistent');
for (const p of [...problems.values()].sort((a, b) => a.rule.localeCompare(b.rule) || b.where.size - a.where.size)) {
  console.log(`${p.rule} (${p.device}): ${p.field} ${p.detail}, on ${[...p.where].slice(0, 3).join('; ')}${p.where.size > 3 ? ` and ${p.where.size - 3} more` : ''}`);
}
process.exit(problems.size ? 1 : 0);
