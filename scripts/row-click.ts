/** Finds DataTable uses without row navigation or a documented exception. */
export function findNonClickableTables(source: string): { line: number; text: string }[] {
  const found: { line: number; text: string }[] = [];
  const pattern = /<DataTable\b[\s\S]*?\/>/g;
  for (const match of source.matchAll(pattern)) {
    const text = match[0];
    const before = source.slice(0, match.index);
    const line = before.split('\n').length;
    const priorLine = before.split('\n').at(-1) ?? '';
    const after = source.slice((match.index ?? 0) + text.length).split('\n', 1)[0] ?? '';
    if (/\bonRowClick\s*=/.test(text) || /row-click-ok:\s*\S/.test(text) || /row-click-ok:\s*\S/.test(priorLine) || /row-click-ok:\s*\S/.test(after)) continue;
    found.push({ line, text: text.replace(/\s+/g, ' ').trim().slice(0, 160) });
  }
  return found;
}
