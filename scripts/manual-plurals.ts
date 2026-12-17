/**
 * Finds hand-written pluralization, such as `n === 1 ? 'row' : 'rows'` or `'s'` tacked on by a ternary. Use `pluralize` instead:
 * `pluralize('row', n, true)` gives "1 row" and "2 rows". Add `// pluralize-ok` to a line that only looks like pluralization.
 */
const STRING = String.raw`(?:'[^']*'|"[^"]*"|\x60[^\x60]*\x60)`;
const PATTERNS: { name: string; test: RegExp }[] = [
  { name: 'a count compared with 1 choosing between two strings', test: new RegExp(String.raw`[=!<>]=?=? ?1 \? ${STRING} : ${STRING}`) },
  { name: 'a ternary that adds or drops an "s"', test: /\? ?(['"`])s?\1 ?: ?(['"`])s?\2/ },
  { name: 'a "(s)" suffix', test: /\b[a-z]+\(s\)/i }
];

export function findManualPlurals(source: string): { line: number; text: string; rule: string }[] {
  const found: { line: number; text: string; rule: string }[] = [];
  source.split('\n').forEach((text, index) => {
    if (text.includes('pluralize-ok') || /^\s*(\/\/|\*|\/\*)/.test(text)) return;
    const hit = PATTERNS.find((pattern) => pattern.test.test(text));
    if (hit) found.push({ line: index + 1, text: text.trim().slice(0, 160), rule: hit.name });
  });
  return found;
}
