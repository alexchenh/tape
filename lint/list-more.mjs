// An oxlint plugin (.oxlintrc.json, `jsPlugins`). A control that shows more of a list is a `ListMore`, which puts it in one
// place on every screen. DESIGN.md, Lists, has the rule.
//
// It reads a button's or link's own words, so it cannot see words that arrive in a variable.
import { readings } from './toast-copy.mjs';

const CONTROLS = new Set(['Button', 'TextButton', 'TextLink', 'button', 'a']);
/** `#` stands for a part that is only known when it runs, such as a count. */
const SHOWS_MORE = /^((show|load) (# )?(all|more|fewer|less|older|newer)\b|(show|load) .*\b(more|fewer|less)$|(see|view) (more|fewer|less)$|(\d+|#) more$)/i;

/** Every way an element's own words can read. */
const words = (element) => element.children.reduce((texts, child) => {
  const next = child.type === 'JSXText' ? [child.value] : child.type === 'JSXExpressionContainer' ? readings(child.expression) : [' '];
  return texts.flatMap((text) => next.map((part) => text + part));
}, ['']).map((text) => text.replaceAll('\u0000', '#').replace(/\s+/g, ' ').trim());

const useListMore = {
  create(context) {
    return {
      JSXElement(node) {
        if (!CONTROLS.has(node.openingElement.name.name)) return;
        const found = words(node).find((text) => SHOWS_MORE.test(text));
        if (found) context.report({ node, message: `Use ListMore from @/components/list-more for “${found.replaceAll('#', '…')}”, so it sits where every other one does (DESIGN.md, Lists).` });
      }
    };
  }
};

export default { meta: { name: 'lists' }, rules: { 'use-list-more': useListMore } };
