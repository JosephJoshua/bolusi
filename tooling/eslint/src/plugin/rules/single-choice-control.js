// bolusi/single-choice-control: a ToggleChip is a checkbox, picked on and off by itself. Chips whose
// `selected` compares one value (`selected={method === row.id}`) answer one question together: that is
// a radio group, which `SegmentedControl` draws across the full width with every answer in view. A
// row of such chips sized to their labels left half the screen empty and announced the wrong role.
// A chip that clears its value when tapped again (`x === v ? '' : v`, a quick pick filling a field or
// a filter) stays a ToggleChip: its onToggle carries that conditional. The PC's `ChipGrid` is read the
// same way: an `isSelected` that compares one value is a radio group (`Segmented`).

/** @type {import('eslint').Rule.RuleModule} */
export default {
  meta: {
    type: 'problem',
    docs: { description: 'One answer of a set is a SegmentedControl, not ToggleChips' },
    messages: {
      radio:
        'These chips pick one value of a set: use `SegmentedControl` (phone) or `Segmented` (PC), or clear the value when the picked chip is tapped again.',
    },
    schema: [],
  },
  create(context) {
    return {
      JSXOpeningElement(node) {
        if (node.name.type !== 'JSXIdentifier') return;
        const grid = node.name.name === 'ChipGrid';
        if (!grid && node.name.name !== 'ToggleChip') return;
        const attr = (name) =>
          node.attributes.find((a) => a.type === 'JSXAttribute' && a.name.name === name);
        const selected = attr(grid ? 'isSelected' : 'selected');
        const value =
          selected?.value?.type === 'JSXExpressionContainer' ? selected.value.expression : null;
        // `isSelected={(id) => id === picked}`: the comparison is the arrow's body.
        const expr = grid && value?.type === 'ArrowFunctionExpression' ? value.body : value;
        const toggle = attr('onToggle');
        const handler =
          toggle?.value?.type === 'JSXExpressionContainer' ? toggle.value.expression : null;
        const source = toggle === undefined ? '' : context.sourceCode.getText(toggle);
        if (/\?/.test(source)) return;
        const compares = expr?.type === 'BinaryExpression' && expr.operator === '===';
        if (compares || setsFixedValue(handler)) context.report({ node, messageId: 'radio' });
      },
    };
  },
};

/** `() => setX(true)` or `() => { setX('a'); }`: a handler whose one call passes only literals. */
function setsFixedValue(handler) {
  if (handler?.type !== 'ArrowFunctionExpression') return false;
  let body = handler.body;
  if (body.type === 'BlockStatement') {
    if (body.body.length !== 1 || body.body[0].type !== 'ExpressionStatement') return false;
    body = body.body[0].expression;
  }
  return (
    body.type === 'CallExpression' &&
    body.arguments.length > 0 &&
    body.arguments.every((arg) => arg.type === 'Literal')
  );
}
