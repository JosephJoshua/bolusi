import { RuleTester } from 'eslint';
import { describe, it } from 'vitest';

import rule from './canonical-json-in-appliers.js';

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const tester = new RuleTester({
  languageOptions: { ecmaVersion: 2022, sourceType: 'module' },
});

tester.run('canonical-json-in-appliers', rule, {
  valid: [
    { code: 'const text = canonicalJson(payload.receipt);' },
    { code: 'const value = JSON.parse(row.itemsJson);' },
  ],
  invalid: [
    { code: 'const text = JSON.stringify(payload.receipt);', errors: [{ messageId: 'stringify' }] },
    {
      code: 'db.insertInto("t").values({ json: JSON.stringify([...ids].sort()) });',
      errors: [{ messageId: 'stringify' }],
    },
  ],
});
