// The made-up store's forecast answering for money about to be spent (spend-check.ts): it stands
// well until about Rp 2 juta more goes out before payday.
import { storeDayOf, type AheadSpendRes } from '@bolusi/schemas';

import { addDays } from './forecast.js';
import type { SpendCheck } from './spend-check.js';

const SPARE = 2_150_000;
const SAFE = 5_000_000;
/** What a part is taken to have cost, for an order's amount. */
const PIECE = 95_000;

export const demoSpendCheck: SpendCheck = (asked) => {
  const amount =
    asked.kind === 'order'
      ? asked.orders
          .flatMap((order) => order.lines)
          .reduce((sum, line) => sum + line.qty * PIECE, 0)
      : asked.amount;
  const left = SAFE + SPARE - amount;
  const payday = addDays(storeDayOf(Date.now()), 8);
  const res: AheadSpendRes = {
    amount,
    unpriced: 0,
    warning:
      left >= SAFE
        ? null
        : {
            kind: left < 0 ? 'empty' : 'safe',
            day: payday,
            left,
            safe: SAFE,
            spare: SPARE,
            next: { kind: 'salary', dueOn: payday, amount: 9_000_000, name: null },
          },
  };
  return Promise.resolve(res);
};
