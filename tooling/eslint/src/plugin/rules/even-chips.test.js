import { RuleTester } from 'eslint';
import { describe, it } from 'vitest';

import rule from './even-chips.js';

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const tester = new RuleTester({
  languageOptions: {
    ecmaVersion: 2022,
    sourceType: 'module',
    parserOptions: { ecmaFeatures: { jsx: true } },
  },
});

tester.run('even-chips', rule, {
  valid: [{ code: '<ChipGrid options={o} isSelected={has} onToggle={toggle} label="x" />' }],
  invalid: [
    {
      code: '<ToggleChip label="Baterai" selected={on} onToggle={toggle} />',
      errors: [{ messageId: 'loose' }],
    },
  ],
});
