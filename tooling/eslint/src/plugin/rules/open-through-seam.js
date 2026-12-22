// bolusi/open-through-seam — a screen hands something to WhatsApp, a map or a share sheet only
// through `openLink` / `shareText` (screen-kit/open-link.ts, and the PC's own beside it).
//
// Those ask first whether the person is practising (shared/outside.ts). A direct `window.open` or
// `Linking.openURL` skips that, and Latihan would write to a real customer.

const LEAVES = { window: ['open'], Linking: ['openURL'], Share: ['share'] };

/** @type {import('eslint').Rule.RuleModule} */
export default {
  meta: {
    type: 'problem',
    docs: { description: 'Links and shares leave the app through openLink and shareText.' },
    schema: [],
    messages: {
      direct:
        'Use openLink (or shareText) from screen-kit/open-link, so nothing leaves the app from Latihan.',
    },
  },
  create(context) {
    return {
      CallExpression({ callee }) {
        const target = callee.type === 'ChainExpression' ? callee.expression : callee;
        if (
          target.type === 'MemberExpression' &&
          target.object.type === 'Identifier' &&
          target.property.type === 'Identifier' &&
          LEAVES[target.object.name]?.includes(target.property.name)
        ) {
          context.report({ node: target, messageId: 'direct' });
        }
      },
    };
  },
};
