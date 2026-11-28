// bolusi/commands-in-hooks: a module's phone screens (`screens/`) and PC screens (`desktop/`) never
// run a command themselves. Each form's command, and the rules around it, live in one shared hook
// beside the module's other platform-free code, and both screens call that hook, so the phone, the
// PC and a later web app cannot drift apart on what saving does.

/** @type {import('eslint').Rule.RuleModule} */
export default {
  meta: {
    type: 'problem',
    docs: {
      description: 'Phone and PC screens call a shared hook instead of running a command',
    },
    messages: {
      command:
        "Command '{{name}}' run from a screen. Put it in the module's shared hook (as in `repair/work-steps.tsx`) and call that hook from both the phone and the PC screen.",
    },
    schema: [],
  },
  create(context) {
    return {
      CallExpression(node) {
        const callee = node.callee;
        if (
          callee.type !== 'MemberExpression' ||
          callee.computed ||
          callee.property.type !== 'Identifier' ||
          callee.property.name !== 'run'
        ) {
          return;
        }
        // A command takes its name and its input; the runner around a hook's submit takes one
        // callback. A name picked at run time is a command too.
        const [first] = node.arguments;
        if (first === undefined) return;
        const literal =
          first.type === 'Literal' && typeof first.value === 'string'
            ? first.value
            : first.type === 'TemplateLiteral'
              ? first.quasis.map((quasi) => quasi.value.cooked).join('…')
              : null;
        if (literal === null && node.arguments.length < 2) return;
        const name = literal ?? context.sourceCode.getText(first);
        context.report({ node, messageId: 'command', data: { name } });
      },
    };
  },
};
