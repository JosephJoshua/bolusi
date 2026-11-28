import { RuleTester } from 'eslint';
import { describe, it } from 'vitest';

import rule from './commands-in-hooks.js';

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const tester = new RuleTester({
  languageOptions: { ecmaVersion: 2022, sourceType: 'module' },
});

tester.run('commands-in-hooks', rule, {
  valid: [
    // The runner around a hook's submit, a print or a photo pick.
    { code: 'void runner.run(() => pick());' },
    { code: 'form.save();' },
    { code: "runtime.query('getTicket', { ticketId });" },
    { code: 'runtime[name](input);' },
  ],
  invalid: [
    {
      code: "void runner.run(() => runtime.run('startWork', { ticketId }));",
      errors: [{ messageId: 'command', data: { name: 'startWork' } }],
    },
    {
      code: "await inventory.run('priceStock', input);",
      errors: [{ messageId: 'command', data: { name: 'priceStock' } }],
    },
    { code: 'runtime.run(`setPrintSettings`, input);', errors: [{ messageId: 'command' }] },
    {
      code: 'runtime.run(command, input);',
      errors: [{ messageId: 'command', data: { name: 'command' } }],
    },
  ],
});
