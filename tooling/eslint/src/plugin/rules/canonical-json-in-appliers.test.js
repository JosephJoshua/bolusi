import { RuleTester } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, it } from 'vitest';

import rule from './canonical-json-in-appliers.js';

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const tester = new RuleTester({
  languageOptions: { parser: tseslint.parser, ecmaVersion: 2022, sourceType: 'module' },
});

const APPLIER = 'packages/modules/src/money/applier.ts';
const DECLARATIONS = 'packages/modules/src/inventory/transfers/requests.ts';

tester.run('canonical-json-in-appliers', rule, {
  valid: [
    { filename: APPLIER, code: 'const text = canonicalJson(payload.receipt);' },
    { filename: APPLIER, code: 'const value = JSON.parse(row.itemsJson);' },
    // A file with no applier compares drafts however it likes.
    {
      filename: 'packages/modules/src/purchasing/order-form.ts',
      code: 'const changed = JSON.stringify(draft) !== JSON.stringify(from);',
    },
  ],
  invalid: [
    {
      filename: APPLIER,
      code: 'const text = JSON.stringify(payload.receipt);',
      errors: [{ messageId: 'stringify' }],
    },
    {
      filename: APPLIER,
      code: 'db.insertInto("t").values({ json: JSON.stringify([...ids].sort()) });',
      errors: [{ messageId: 'stringify' }],
    },
    // An applier kept beside its op declarations, in a file of any name.
    {
      filename: DECLARATIONS,
      code: [
        'const json = JSON.stringify(lines);',
        'const applied: ProjectionApplier<Db> = async (db, op) => {',
        '  await db.insertInto("t").values({ linesJson: json }).execute();',
        '};',
      ].join('\n'),
      errors: [{ messageId: 'stringify' }],
    },
    {
      filename: 'packages/modules/src/inventory/barcode-assign.ts',
      code: 'const apply: Applier = async (db, op) => { JSON.stringify(op.payload); };',
      errors: [{ messageId: 'stringify' }],
    },
  ],
});
