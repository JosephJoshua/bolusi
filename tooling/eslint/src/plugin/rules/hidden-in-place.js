// bolusi/hidden-in-place: a part of a phone screen is hidden with `Shown` (packages/ui), never with
// `display: 'none'` alone. What is hidden stays mounted, and so do its back arrow and its open sheets:
// only `Shown` also keeps them from answering Android's back in place of what is on screen.

/** @type {import('eslint').Rule.RuleModule} */
export default {
  meta: {
    type: 'problem',
    docs: {
      description: "No display: 'none' in phone screens: hide what stays mounted with Shown",
    },
    messages: {
      place:
        "Hidden this way it still answers Android's back. Wrap it in `<Shown when={…}>` from @bolusi/ui.",
    },
    schema: [],
  },
  create(context) {
    return {
      Property(node) {
        const name =
          node.key.type === 'Identifier'
            ? node.key.name
            : node.key.type === 'Literal'
              ? node.key.value
              : null;
        if (node.computed || name !== 'display') return;
        const values =
          node.value.type === 'ConditionalExpression'
            ? [node.value.consequent, node.value.alternate]
            : [node.value];
        if (values.some((value) => value.type === 'Literal' && value.value === 'none')) {
          context.report({ node, messageId: 'place' });
        }
      },
    };
  },
};
