// What stays open when someone stops working at a store (owner decision 2026-12-25): the servisan
// they hold go back to "Belum ada teknisi", where whoever gives out work gives them to someone else,
// and the owner is told of them and of a kasbon still owed before the person leaves.
import { PAY_PERMISSION } from '../pay/constants.js';
import { boardFilter } from './flows.js';
import type { LeaverHolds } from './leaver-lines.js';
import type { RepairRuntime } from './runtime.js';

/** What `person` still holds in this store. */
export async function leaverHolds(
  runtime: Pick<RepairRuntime, 'query' | 'hasPermission' | 'pay'>,
  person: { readonly id: string },
): Promise<LeaverHolds> {
  const { pay } = runtime;
  const [servisan, kasbon] = await Promise.all([
    runtime
      .query('countTickets', { filter: boardFilter('mine', person.id, 0) })
      .then((page) => page.rows[0]!.count),
    pay === undefined || !pay.hasPermission(PAY_PERMISSION.advances)
      ? 0
      : pay.query('kasbonBalances', { userIds: [person.id] }).then((page) => page.rows[0]!.balance),
  ]);
  return { servisan, kasbon };
}
