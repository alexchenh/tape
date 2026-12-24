import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

/** Names that hold an address: `email`, `user.email`, `viewerEmail`. `emailVerified` is not one. */
const NAMED_EMAIL = /^(email|\w*Email)$/;

/**
 * The places a file prints an address without `Email` from components/email.tsx:
 * an expression in the text of an element, an attribute (other than the address's own prop or an aria-* label), or a template string
 * (a toast, a title) that names an address. A name like `email` or `user.email` is what it looks for.
 */
export function rawEmails(source: string): string[] {
  const file = ts.createSourceFile('file.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];
  // A tag named `Email` is the component.
  const names = (node: ts.Node): boolean => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxClosingElement(node)) return false;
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

test('the admin users table prints an email address only through Email', () => {
  const page = readFileSync(new URL('../src/components/admin-users-page.tsx', import.meta.url), 'utf8');
  assert.ok(page.includes('<Email value={user.email} />'));
  assert.deepEqual(rawEmails(page), [], 'Print an address on this page with <Email value={…} /> from @/components/email.');
});

test('the guard flags a raw address and passes the allowed uses', () => {
  const flagged = ['<b>{user.email}</b>', '<b title={user.email}>x</b>', '<Input value={email} />', 'toast.success(`Hi ${user.email}`)', 'const label = "Hi " + email;', '<b>{`Signed in as ${viewer.email}`}</b>'];
  for (const code of flagged) assert.equal(rawEmails(code).length > 0, true, code);
  const allowed = ['<Email value={user.email} />', '<Button aria-label={`Edit ${user.email}`} />', '<NameForm email={me.email} />', '<b>{user.emailVerified ? "Yes" : "No"}</b>', '<b>{user.name}</b>'];
  for (const code of allowed) assert.deepEqual(rawEmails(code), [], code);
});
