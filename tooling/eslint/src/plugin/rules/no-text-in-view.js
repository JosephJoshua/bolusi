// bolusi/no-text-in-view: React Native draws text only inside <Text>. A string right under a View,
// even one space, stops the screen on a real phone, while the browser build draws it without a word.

const VIEWS = new Set([
  'View',
  'Animated.View',
  'KeyboardAvoidingView',
  'Pressable',
  'SafeAreaView',
  'ScrollView',
]);

/** `View`, or `Animated.View`. */
function elementName(name) {
  if (name.type === 'JSXIdentifier') return name.name;
  if (name.type === 'JSXMemberExpression' && name.object.type === 'JSXIdentifier') {
    return `${name.object.name}.${name.property.name}`;
  }
  return '';
}

/** Whether JSX keeps this child as a string: line breaks and their indentation are dropped. */
function isString(child) {
  if (child.type === 'JSXText') {
    return child.value.trim() !== '' || (child.value !== '' && !child.value.includes('\n'));
  }
  if (child.type !== 'JSXExpressionContainer') return false;
  const { expression } = child;
  return (
    expression.type === 'TemplateLiteral' ||
    (expression.type === 'Literal' && ['string', 'number'].includes(typeof expression.value))
  );
}

/** @type {import('eslint').Rule.RuleModule} */
export default {
  meta: {
    type: 'problem',
    docs: { description: 'No string directly under a View: React Native needs it inside <Text>' },
    messages: {
      text: 'A string under a View stops the screen on a phone. Put it in a <Text>, or remove the stray space.',
    },
    schema: [],
  },
  create(context) {
    const check = (children) => {
      for (const child of children) {
        if (isString(child)) context.report({ node: child, messageId: 'text' });
        // A fragment draws its children straight into the View.
        else if (child.type === 'JSXFragment') check(child.children);
      }
    };
    return {
      JSXElement(node) {
        if (VIEWS.has(elementName(node.openingElement.name))) check(node.children);
      },
    };
  },
};
