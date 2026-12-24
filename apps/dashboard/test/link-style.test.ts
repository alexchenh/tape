import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

/** The `underline` class itself, with any variant in front. `no-underline` and `underline-offset-4` are not it. */
const UNDERLINE = /(^|[\s:])underline!?($|\s)/;

/**
 * The places a file gives a link a look of its own instead of using components/text-link.tsx:
 * a bare `<a>`, an `underline` class, or a Button styled as a link. A bare `<a>` is fine when something else gives it its look
 * (a `render={<a />}`, or `buttonVariants`), or under a `link-ok:` comment that says why, such as a whole row that is a link.
 */
export function ownLinkStyles(source: string): string[] {
  const file = ts.createSourceFile('file.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const lines = source.split('\n');
  const found: string[] = [];
  const line = (node: ts.Node) => file.getLineAndCharacterOfPosition(node.getStart(file)).line;
  const report = (node: ts.Node, why: string) => { found.push(`${why} (line ${line(node) + 1})`); };
  const rendered = (node: ts.Node): boolean => !!node.parent && ((ts.isJsxAttribute(node.parent) && node.parent.name.getText(file) === 'render') || rendered(node.parent));
  const visit = (node: ts.Node) => {
    if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && node.tagName.getText(file) === 'a') {
      const excused = rendered(node) || node.getText(file).includes('buttonVariants(') || /link-ok: \S/.test(lines[line(node) - 1] ?? '');
      if (!excused) report(node, 'a bare <a>');
    }
    if ((ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) && UNDERLINE.test(node.text)) report(node, 'an underline class');
    if (ts.isJsxAttribute(node) && node.name.getText(file) === 'variant' && node.initializer && ts.isStringLiteral(node.initializer) && node.initializer.text === 'link') report(node, 'variant="link"');
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

test('every text link gets its look from TextLink or TextButton', () => {
  const src = new URL('../src/', import.meta.url);
  // components/ui is shadcn's own, and text-link.tsx is where the look is defined.
  const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.tsx') && !name.startsWith('components/ui/') && name !== 'components/text-link.tsx');
  assert.ok(files.length > 20);
  const found = files.flatMap((name) => ownLinkStyles(readFileSync(new URL(name, src), 'utf8')).map((why) => `${name}: ${why}`));
  assert.deepEqual(found, [], 'Use TextLink or TextButton from @/components/text-link (DESIGN.md, Links).');
});

test('the guard flags a hand-styled link and passes the allowed uses', () => {
  const flagged = ['<a href="/x">x</a>', '<a href="/x" className="underline underline-offset-4">x</a>', '<span className="hover:underline">x</span>', 'const c = "[&_a]:underline";', 'const c = `a ${b} underline`;', '<Button variant="link">x</Button>'];
  for (const code of flagged) assert.equal(ownLinkStyles(code).length > 0, true, code);
  const allowed = ['<TextLink href="/x">x</TextLink>', '<Button render={<a href="/x" />}>x</Button>', '<a href="/x" className={buttonVariants()}>x</a>', '<div>\n{/* link-ok: the whole row */}\n<a href="/x">x</a></div>', '<span className="underline-offset-4 hover:no-underline no-underline">x</span>'];
  for (const code of allowed) assert.deepEqual(ownLinkStyles(code), [], code);
});
