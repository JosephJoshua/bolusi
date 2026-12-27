import { RuleTester } from 'eslint';
import { describe, it } from 'vitest';

import rule from './hidden-in-place.js';

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const tester = new RuleTester({
  languageOptions: { ecmaVersion: 2022, sourceType: 'module' },
});

tester.run('hidden-in-place', rule, {
  valid: [{ code: "const s = { row: { display: 'flex' } };" }, { code: 'const s = { display };' }],
  invalid: [
    { code: "const s = { hidden: { display: 'none' } };", errors: [{ messageId: 'place' }] },
    { code: "const s = { display: on ? 'flex' : 'none' };", errors: [{ messageId: 'place' }] },
  ],
});
