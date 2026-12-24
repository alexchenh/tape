import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

const BUTTONS = new Set(['Button', 'InputGroupButton', 'QuestionnaireSubmit', 'QuestionnaireNext', 'QuestionnaireSkip', 'AlertDialogAction', 'AlertDialogCancel', 'DialogClose']);
/** Icons that say which way, or that something opens: previous, next, leaves the app. A spinner is progress. */
const ALWAYS = /^(Chevron|ExternalLink$|LoaderCircle$|Spinner$|RefreshCw$)/;

type Opening = ts.JsxOpeningElement | ts.JsxSelfClosingElement;
const openingOf = (node: ts.Node): Opening | null => ts.isJsxElement(node) ? node.openingElement : ts.isJsxSelfClosingElement(node) ? node : null;

/**
 * The buttons with words on them that break DESIGN.md, Buttons and icons: an icon that the rule does not allow, an icon without
 * `data-icon`, or a link to another site without the icon that says so. An `icon-ok:` comment above an icon's button says why.
 */
export function buttonIconProblems(source: string): string[] {
  const file = ts.createSourceFile('file.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const lines = source.split('\n');
  const found: string[] = [];
  const icons = new Set(['Icon', 'Spinner']);
  for (const statement of file.statements) {
    if (!ts.isImportDeclaration(statement) || (statement.moduleSpecifier as ts.StringLiteral).text !== 'lucide-react') continue;
    const named = statement.importClause?.namedBindings;
    if (named && ts.isNamedImports(named)) for (const element of named.elements) icons.add(element.name.text);
  }
  const attribute = (node: Opening, name: string) => node.attributes.properties.find((item): item is ts.JsxAttribute => ts.isJsxAttribute(item) && item.name.getText(file) === name);
  const inside = (node: ts.Node, match: (opening: Opening) => boolean): Opening[] => {
    const all: Opening[] = [];
    const walk = (child: ts.Node) => {
      const opening = openingOf(child);
      if (opening && match(opening)) all.push(opening);
      ts.forEachChild(child, walk);
    };
    ts.forEachChild(node, walk);
    return all;
  };
  /** A trigger draws its own children in the button handed to `render`. */
  const rendersButton = (opening: Opening) => {
    const render = attribute(opening, 'render')?.initializer;
    if (!render || !ts.isJsxExpression(render) || !render.expression) return null;
    const button = openingOf(render.expression);
    return button && BUTTONS.has(button.tagName.getText(file)) ? button : null;
  };
  const visit = (node: ts.Node) => {
    const own = openingOf(node);
    const handed = own && rendersButton(own);
    const button = handed ?? (own && BUTTONS.has(own.tagName.getText(file)) ? own : null);
    const size = button && attribute(button, 'size')?.initializer?.getText(file);
    // An icon-only button is the other rule: it needs its icon, and a name.
    if (own && button && ts.isJsxElement(node) && !size?.includes('icon')) {
      const line = file.getLineAndCharacterOfPosition(node.getStart(file)).line;
      const report = (why: string) => { found.push(`${why} (line ${line + 1})`); };
      // Its words are hidden on a phone, so there the icon is all of it.
      const dropsLabel = /max-sm:sr-only/.test(node.getText(file));
      const excused = /icon-ok: \S/.test(lines[line - 1] ?? '');
      const drawn = inside(node, (opening) => icons.has(opening.tagName.getText(file)));
      for (const icon of drawn) {
        const name = icon.tagName.getText(file);
        if (!ALWAYS.test(name) && !dropsLabel && !excused) report(`a button with words has a <${name}>`);
        if (!dropsLabel && !attribute(icon, 'data-icon') && name !== 'Icon') report(`<${name}> needs data-icon`);
      }
      const render = attribute(button, 'render')?.initializer?.getText(file) ?? '';
      if (render.includes('target="_blank"') && !drawn.some((icon) => icon.tagName.getText(file) === 'ExternalLink')) report('a link to another site needs <ExternalLink>');
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

test('buttons with words have icons only where DESIGN.md allows them', () => {
  const src = new URL('../src/', import.meta.url);
  const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.tsx') && !name.startsWith('components/ui/'));
  assert.ok(files.length > 20);
  const found = files.flatMap((name) => buttonIconProblems(readFileSync(new URL(name, src), 'utf8')).map((why) => `${name}: ${why}`));
  assert.deepEqual(found, [], 'Buttons are text-only unless DESIGN.md, Buttons and icons, says otherwise.');
});

test('the guard flags a decorative icon and passes the allowed ones', () => {
  const of = (body: string) => buttonIconProblems(`import { ChevronRight, ExternalLink, LoaderCircle, Plus, RefreshCw } from 'lucide-react';\nconst x = ${body};`);
  const flagged = [
    '<Button><Plus data-icon="inline-start" />Add alert</Button>',
    '<Button>{busy ? <LoaderCircle data-icon="inline-start" /> : <Plus data-icon="inline-start" />}Add</Button>',
    '<Button><RefreshCw />Refresh</Button>',
    '<Button render={<a href="https://x.test" target="_blank" />}>Open it</Button>',
    '<DropdownMenuTrigger render={<Button />}><Plus data-icon="inline-start" />New</DropdownMenuTrigger>'
  ];
  for (const code of flagged) assert.notDeepEqual(of(code), [], code);
  const allowed = [
    '<Button>Add alert</Button>',
    '<Button>{busy && <LoaderCircle data-icon="inline-start" />}Save</Button>',
    '<Button>All events<ChevronRight data-icon="inline-end" /></Button>',
    '<Button render={<a href="https://x.test" target="_blank" />}>Open it<ExternalLink data-icon="inline-end" /></Button>',
    '<Button><Plus /><span className="max-sm:sr-only">Add</span></Button>',
    '<Button size="icon-sm" aria-label="Add"><Plus /></Button>',
    '<div>\n{/* icon-ok: it takes the send arrow’s place */}\n<Button><Plus data-icon="inline-start" />Steer</Button></div>'
  ];
  for (const code of allowed) assert.deepEqual(of(code), [], code);
});
