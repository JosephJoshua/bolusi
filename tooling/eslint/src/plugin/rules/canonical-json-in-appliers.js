// bolusi/canonical-json-in-appliers: an applier stores JSON through `canonicalJson`, never
// `JSON.stringify`.
//
// An op's payload reaches an applier with its keys in whatever order its path produced: the order
// the command built them on the writing device, or sorted on a device that pulled the op or rebuilt
// it from the signed text. `JSON.stringify` keeps that order, so the same op stored different bytes
// on the device that wrote it than on every other device and the server (a money receipt, an
// approval's input, a part's field values), and their rows never compared equal.
//
// A file holds appliers when it is named applier.ts or names an applier type (`ProjectionApplier`,
// `Applier`, any type ending in `Applier`), so an applier kept beside its op declarations is held
// to the same rule.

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
    let holdsAppliers = /(^|[\\/])applier\.ts$/.test(context.filename);
    /** @type {import('estree').Node[]} */
    const stringified = [];
    return {
      TSTypeReference(node) {
        const name = node.typeName.type === 'Identifier' ? node.typeName.name : null;
        if (name !== null && name.endsWith('Applier')) holdsAppliers = true;
      },
      CallExpression(node) {
        const callee = node.callee;
        if (
          callee.type === 'MemberExpression' &&
          callee.object.type === 'Identifier' &&
          callee.object.name === 'JSON' &&
          callee.property.type === 'Identifier' &&
          callee.property.name === 'stringify'
        ) {
          stringified.push(node);
        }
      },
      'Program:exit'() {
        if (!holdsAppliers) return;
        for (const node of stringified) context.report({ node, messageId: 'stringify' });
      },
    };
  },
};
