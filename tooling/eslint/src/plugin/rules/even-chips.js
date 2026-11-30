// bolusi/even-chips: on the PC, several on/off answers stand in a `ChipGrid`, equal cells in
// columns. Loose `ToggleChip`s sized to their labels wrapped into ragged rows of uneven pills (the
// repairs asked for, a brand's quick picks), which the owner read as a mess.

/** @type {import('eslint').Rule.RuleModule} */
export default {
  meta: {
    type: 'problem',
    docs: { description: 'PC on/off answers stand in a ChipGrid, not loose ToggleChips' },
    messages: {
      loose:
        'Several on/off answers go in a `ChipGrid` (equal cells in columns); loose chips wrap into ragged rows.',
    },
    schema: [],
  },
  create(context) {
    return {
      JSXOpeningElement(node) {
        if (node.name.type === 'JSXIdentifier' && node.name.name === 'ToggleChip') {
          context.report({ node, messageId: 'loose' });
        }
      },
    };
  },
};
