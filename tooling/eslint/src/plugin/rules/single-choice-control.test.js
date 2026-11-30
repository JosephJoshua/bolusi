import { RuleTester } from 'eslint';
import { describe, it } from 'vitest';

import rule from './single-choice-control.js';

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

tester.run('single-choice-control', rule, {
  valid: [
    { code: '<ToggleChip selected={line.done} onToggle={() => toggle(line)} />' },
    { code: "<ToggleChip selected={c === v} onToggle={() => set(c === v ? '' : v)} />" },
    { code: '<Chip selected={a === b} onToggle={() => set(b)} />' },
    { code: '<ToggleChip selected={on} onToggle={() => setOn(!on)} />' },
    { code: "<ToggleChip selected={on} onToggle={() => update({ stock: on ? 'a' : 'b' })} />" },
    { code: "<ChipGrid isSelected={(c) => c === v} onToggle={(c) => set(c === v ? '' : c)} />" },
    { code: '<ChipGrid isSelected={(id) => ids.includes(id)} onToggle={toggle} />' },
  ],
  invalid: [
    {
      code: '<ToggleChip selected={method === row.id} onToggle={() => setMethod(row.id)} />',
      errors: [{ messageId: 'radio' }],
    },
    {
      code: '<ToggleChip selected={!archived} onToggle={() => setArchived(false)} />',
      errors: [{ messageId: 'radio' }],
    },
    {
      code: "<ToggleChip selected={mode} onToggle={() => { setMode('all'); }} />",
      errors: [{ messageId: 'radio' }],
    },
    {
      code: '<ChipGrid isSelected={(id) => id === method} onToggle={setMethod} />',
      errors: [{ messageId: 'radio' }],
    },
  ],
});
