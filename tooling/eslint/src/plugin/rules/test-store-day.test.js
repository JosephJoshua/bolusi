// The failing fixtures for bolusi/test-store-day: each invalid case reports, each valid one does not.
import { RuleTester } from 'eslint';
import { describe, it } from 'vitest';

import rule from './test-store-day.js';

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const tester = new RuleTester({
  languageOptions: { ecmaVersion: 2022, sourceType: 'module' },
});

tester.run('test-store-day', rule, {
  valid: [
    'const today = storeDayBounds(Date.now()).start;',
    'const at = new Date(1_797_000_000_000);',
    'const day = new Date(Date.UTC(2026, 11, 12));',
    'const parsed = new Date("2026-12-12T00:00:00Z");',
  ],
  invalid: [
    {
      code: 'const now = new Date(); const day = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());',
      errors: [{ messageId: 'now' }],
    },
    { code: 'const day = new Date().toISOString().slice(0, 10);', errors: [{ messageId: 'now' }] },
    { code: 'const noon = new Date; noon.setHours(12);', errors: [{ messageId: 'now' }] },
  ],
});
