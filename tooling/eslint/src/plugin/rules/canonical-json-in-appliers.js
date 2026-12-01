// bolusi/canonical-json-in-appliers: an applier stores JSON through `canonicalJson`, never
// `JSON.stringify`.
//
// An op's payload reaches an applier with its keys in whatever order its path produced: the order
// the command built them on the writing device, or sorted on a device that pulled the op or rebuilt
// it from the signed text. `JSON.stringify` keeps that order, so the same op stored different bytes
// on the device that wrote it than on every other device and the server (a money receipt, an
// approval's input, a part's field values), and their rows never compared equal.

/** @type {import('eslint').Rule.RuleModule} */
export default {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Appliers store JSON in canonical key order, so every device folds the same bytes',
    },
    messages: {
      stringify:
        'An applier stores JSON with `canonicalJson` (modules/src/shared/canonical-json.ts): `JSON.stringify` keeps the payload key order of the path the op came by, so devices store different bytes for one op.',
    },
    schema: [],
  },
  create(context) {
    return {
      CallExpression(node) {
        const callee = node.callee;
        if (
          callee.type === 'MemberExpression' &&
          callee.object.type === 'Identifier' &&
          callee.object.name === 'JSON' &&
          callee.property.type === 'Identifier' &&
          callee.property.name === 'stringify'
        ) {
          context.report({ node, messageId: 'stringify' });
        }
      },
    };
  },
};
