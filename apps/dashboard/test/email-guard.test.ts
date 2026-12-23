import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import { maskEmail, maskEmails, remarkEmails, splitEmails } from '../src/lib/email.ts';

/** Names that hold an address: `email`, `user.email`, `viewerEmail`. `emailVerified` is not one. */
const NAMED_EMAIL = /^(email|\w*Email)$/;

/**
 * The places a file prints an address without `Email` or `EmailsIn` from components/email.tsx:
 * an expression in the text of an element, an attribute (other than the address's own prop or an aria-* label), or a template string
 * (a toast, a title) that names an address. A name like `email` or `user.email` is what it looks for.
 */
export function rawEmails(source: string): string[] {
  const file = ts.createSourceFile('file.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];
  // A tag named `Email` is the component. `maskEmail(email)` hands back dots, so what is inside it is safe.
  const names = (node: ts.Node): boolean => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxClosingElement(node)) return false;
    if (ts.isCallExpression(node) && /^maskEmails?$/.test(node.expression.getText(file))) return false;
    return (ts.isIdentifier(node) && NAMED_EMAIL.test(node.text)) || ts.forEachChild(node, names) === true;
  };
  const report = (node: ts.Node, why: string) => { found.push(`${why}: ${node.getText(file).slice(0, 60)} (line ${file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1})`); };
  const inAria = (node: ts.Node) => ts.isJsxAttribute(node.parent.parent) && /^aria-/.test(node.parent.parent.name.getText(file));
  const visit = (node: ts.Node) => {
    if (ts.isJsxExpression(node) && node.expression && names(node.expression)) {
      const attribute = ts.isJsxAttribute(node.parent) ? node.parent : null;
      if (!attribute) report(node, 'printed as text');
      else if (!inAria(node.expression) && !/^(aria-.*|value|email|key)$/.test(attribute.name.getText(file))) report(node, 'in an attribute');
    }
    if (ts.isTemplateExpression(node) && names(node) && !(ts.isJsxExpression(node.parent) && ts.isJsxAttribute(node.parent.parent) && /^aria-/.test(node.parent.parent.name.getText(file)))) report(node, 'in a template string');
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken && names(node) && !(ts.isJsxExpression(node.parent) && ts.isJsxAttribute(node.parent.parent) && /^aria-/.test(node.parent.parent.name.getText(file)))) report(node, 'joined into a string');
    ts.forEachChild(node, visit);
  };
  visit(file);
  // `value` is only the address's own prop on Email, so any other element given an address as `value` shows it (an input, for one).
  const checkValue = (node: ts.Node) => {
    if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && node.tagName.getText(file) !== 'Email') {
      for (const attribute of node.attributes.properties) if (ts.isJsxAttribute(attribute) && attribute.name.getText(file) === 'value' && attribute.initializer && names(attribute.initializer)) report(attribute, 'shown through value');
    }
    ts.forEachChild(node, checkValue);
  };
  checkValue(file);
  return found;
}

const sources = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
  const path = join(dir, entry.name);
  if (entry.isDirectory()) return entry.name === 'ui' ? [] : sources(path);
  return entry.name.endsWith('.tsx') ? [path] : [];
});

test('no screen prints an email address except through Email or EmailsIn', () => {
  const root = new URL('../src', import.meta.url).pathname;
  const files = sources(root);
  assert.ok(files.length > 20);
  const problems = files.flatMap((path) => rawEmails(readFileSync(path, 'utf8')).map((problem) => `${path.slice(root.length + 1)}: ${problem}`));
  assert.deepEqual(problems, [], 'Print an address with <Email value={…} /> (or <EmailsIn text={…} /> for text that may hold one) from @/components/email.');
});

test('the guard flags a raw address and passes the allowed uses', () => {
  const flagged = ['<b>{user.email}</b>', '<b title={user.email}>x</b>', '<Input value={email} />', 'toast.success(`Hi ${user.email}`)', 'const label = "Hi " + email;', '<b>{`Signed in as ${viewer.email}`}</b>'];
  for (const code of flagged) assert.equal(rawEmails(code).length > 0, true, code);
  const allowed = ['<Email value={user.email} />', '<Button aria-label={`Edit ${user.email}`} />', '<NameForm email={me.email} />', '<b>{user.emailVerified ? "Yes" : "No"}</b>', '<b>{user.name}</b>'];
  for (const code of allowed) assert.deepEqual(rawEmails(code), [], code);
});

test('an address is cut out of text, and its mask holds none of its letters', () => {
  assert.deepEqual(splitEmails('Ask a.b+c@example.com or d@x.example.org, please'), [
    { text: 'Ask ', address: false }, { text: 'a.b+c@example.com', address: true }, { text: ' or ', address: false }, { text: 'd@x.example.org', address: true }, { text: ', please', address: false }
  ]);
  assert.deepEqual(splitEmails('no address here, 5 @ 6'), [{ text: 'no address here, 5 @ 6', address: false }]);
  assert.equal(maskEmail('a@example.com'), '•••••••••••••');
  assert.equal(maskEmails('Mail a@example.com now'), 'Mail ••••••••••••• now');
});

test('the markdown plugin turns an address in text into its own element and leaves the rest', () => {
  const tree = { type: 'root', children: [{ type: 'paragraph', children: [{ type: 'text', value: 'Hi a@example.com!' }] }] };
  remarkEmails()(tree);
  const [before, mention, after] = (tree.children[0] as { children: Array<{ type: string; value?: string; data?: { hName: string }; children?: Array<{ value: string }> }> }).children;
  assert.equal(before.value, 'Hi ');
  assert.equal(mention.data?.hName, 'tape-email');
  assert.equal(mention.children?.[0].value, 'a@example.com');
  assert.equal(after.value, '!');
});
