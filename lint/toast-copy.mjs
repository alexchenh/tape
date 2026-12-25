// An oxlint plugin (.oxlintrc.json, `jsPlugins`). A toast is a sentence: it starts with a capital, ends with a period,
// a question mark or an ellipsis, and is in sentence case. DESIGN.md has the rule.
//
// It reads the words where they are written: in a toast call, and in a call to a function in the same file that hands
// its argument to a toast. It cannot read a message that arrives from somewhere else, such as an error from the server.

/** Stands for a part of a message that is only known when it runs. */
const UNKNOWN = '\u0000';
/** Capitalized wherever they are. A word with a capital inside it (CrowdVolt, ChatGPT) or all capitals (PNG) needs no entry. */
const NAMES = new Set(['Tape', 'Claude', 'Cursor', 'Codex', 'Gmail']);

/** Every way a message expression can read. */
export function readings(node) {
  if (!node) return [UNKNOWN];
  if (node.type === 'Literal' && typeof node.value === 'string') return [node.value];
  if (node.type === 'TemplateLiteral') return [node.quasis.map((quasi) => quasi.value.cooked).join(UNKNOWN)];
  if (node.type === 'ConditionalExpression') return [...readings(node.consequent), ...readings(node.alternate)];
  if (node.type === 'LogicalExpression') return [...readings(node.left), ...readings(node.right)];
  if (node.type === 'BinaryExpression' && node.operator === '+') return readings(node.left).flatMap((left) => readings(node.right).map((right) => left + right));
  return [UNKNOWN];
}

function problemWith(text) {
  if (text === UNKNOWN) return null;
  if (/^[a-z]/.test(text)) return 'starts with a capital';
  if (!/[.?…]$/.test(text)) return 'ends with a period, a question mark or an ellipsis';
  const words = text.split(/\s+/);
  const titled = words.find((word, index) => index > 0 && !/[.?:…]$/.test(words[index - 1]) && /^[A-Z][a-z’']*[,.?]?$/.test(word) && !NAMES.has(word.replace(/[,.?]$/, '')));
  return titled ? `is in sentence case, so not “${titled.replace(/[,.?]$/, '')}”` : null;
}

const isToast = (callee) => (callee.type === 'Identifier' && callee.name === 'toast')
  || (callee.type === 'MemberExpression' && callee.object.name === 'toast' && callee.property.name !== 'dismiss')
  // `(partial ? toast.warning : toast.success)(text)`
  || (callee.type === 'ConditionalExpression' && isToast(callee.consequent) && isToast(callee.alternate));

/** The nearest named function around `node` that takes `name`, and where in its arguments. */
function handedIn(node, name) {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (!/Function/.test(parent.type)) continue;
    const index = parent.params.findIndex((param) => (param.type === 'AssignmentPattern' ? param.left : param).name === name);
    if (index < 0) continue;
    const called = parent.id?.name ?? (parent.parent?.type === 'VariableDeclarator' ? parent.parent.id.name : null);
    return called ? { called, index } : null;
  }
  return null;
}

const toastCopy = {
  create(context) {
    const calls = [];
    const wrappers = new Map();
    const check = (node) => {
      for (const text of readings(node)) {
        const problem = problemWith(text);
        if (problem) context.report({ node, message: `A toast ${problem}: “${text.replaceAll(UNKNOWN, '…')}” (DESIGN.md, Toasts).` });
      }
    };
    return {
      CallExpression(node) {
        calls.push(node);
        if (!isToast(node.callee) || !node.arguments[0]) return;
        const message = node.arguments[0];
        check(message);
        if (message.type === 'Identifier') {
          const found = handedIn(node, message.name);
          if (found) wrappers.set(found.called, found.index);
        }
      },
      'Program:exit'() {
        for (const call of calls) {
          const index = wrappers.get(call.callee.name);
          if (index !== undefined && call.arguments[index]) check(call.arguments[index]);
        }
      }
    };
  }
};

export default { meta: { name: 'tape' }, rules: { 'toast-copy': toastCopy } };
