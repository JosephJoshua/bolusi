// What stays open when someone stops working at a store (owner decision 2026-12-25): the servisan
// they hold go back to "Belum ada teknisi", where whoever gives out work gives them to someone else,
// and the owner is told of them, of a kasbon still owed and of cash for the owner nobody confirmed
// before the person leaves.
import { readHandovers } from '../money/handovers.js';
import { PAY_PERMISSION } from '../pay/constants.js';
import { boardFilter } from './flows.js';
import type { LeaverHolds } from './leaver-lines.js';
import type { RepairRuntime } from './runtime.js';

/** What `person` still holds in this store. */
export async function leaverHolds(
  runtime: Pick<RepairRuntime, 'query' | 'hasPermission' | 'pay' | 'money'>,
  person: { readonly id: string },
): Promise<LeaverHolds> {
  const { pay } = runtime;
  const [servisan, kasbon, handovers] = await Promise.all([
    runtime
      .query('countTickets', { filter: boardFilter('mine', person.id, 0) })
      .then((page) => page.rows[0]!.count),
    pay === undefined || !pay.hasPermission(PAY_PERMISSION.advances)
      ? 0
      : pay.query('kasbonBalances', { userIds: [person.id] }).then((page) => page.rows[0]!.balance),
    readHandovers(runtime.money, person.id),
  ]);
  return {
    servisan,
    kasbon,
    handedCash: (handovers ?? []).reduce((sum, entry) => sum + entry.amount, 0),
  };
}
