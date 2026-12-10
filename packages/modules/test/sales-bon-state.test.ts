// Bon past its due date: the counter gives no new bon, an owner or Manajer still may (warned).
import { expect, test } from 'vitest';

import { bonState } from '../src/sales/sale-bon.js';

const terms = { bonLimit: 500_000, bonOwed: 100_000, bonOverdue: 100_000 };
const draft = { on: true, amount: 50_000 };

test('overdue bon holds the counter back but not someone allowed to give it anyway', () => {
  expect(bonState(draft, terms, true, 80_000).status).toBe('overdue');
  const allowed = bonState(draft, terms, true, 80_000, true);
  expect(allowed.status).toBe('ok');
  expect(allowed.applied).toBe(50_000);
});
