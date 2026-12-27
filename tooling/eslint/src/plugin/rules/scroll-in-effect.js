// bolusi/scroll-in-effect: an effect never returns what a scroll call answers.
//
// Chromium's scroll methods return a promise, and React calls whatever an effect returns as its
// cleanup, so `useEffect(() => box.scrollIntoView())` crashes the page when the component goes
// away. The DOM types still say void and jsdom has no scrolling, so neither tsc nor a unit test sees it.

const EFFECT = /^use(Layout|Insertion)?Effect$/;
const SCROLL = /^scroll(IntoView|To|By)?$/;

/** The call an expression ends in, seen through `a?.b()`. */
const callOf = (node) => (node.type === 'ChainExpression' ? node.expression : node);

/** @type {import('eslint').Rule.RuleModule} */
export default {
  meta: {
    type: 'problem',
    docs: { description: "An effect never returns a scroll call's answer" },
    messages: {
      returned:
        'Put the scroll in braces: Chromium answers a promise, which React would call as the cleanup of this effect and crash.',
    },
    schema: [],
  },
  create(context) {
    return {
      CallExpression(node) {
        const { callee } = node;
        const name = callee.type === 'MemberExpression' ? callee.property.name : callee.name;
        const [effect] = node.arguments;
        if (!EFFECT.test(name ?? '')) return;
        if (effect?.type !== 'ArrowFunctionExpression' || !effect.expression) return;
        const call = callOf(effect.body);
        if (call.type !== 'CallExpression' || call.callee.type !== 'MemberExpression') return;
        if (!SCROLL.test(call.callee.property.name ?? '')) return;
        context.report({ node: effect.body, messageId: 'returned' });
      },
    };
  },
};
