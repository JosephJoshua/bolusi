// What this customer paid the last time for the same phone and the same repairs, shown while a price
// is typed (intake, and the first price after a check). A konter agrees its own prices with the
// store, so the counter sees the figure instead of remembering it. It is only ever a servisan that
// went home repaired and is paid in full, for exactly these repairs and grades: anything less says
// nothing, and it never fills the price in.
import { formatDayInText, formatMoney, joinFactsWhole, keepCodeWhole } from '@bolusi/i18n';

import { MONEY_PERMISSION } from '../money/constants.js';
import { useSettledValue } from '../screen-kit/settled.js';

import { PAST_REPAIRS_LIMIT } from './customer-repairs.js';
import { sameDeviceModel } from './device-models.js';
import type { IntakeDraft } from './flows.js';
import { tn } from './i18n.js';
import { gradeOf, type IntakeOptionLists } from './intake-options.js';
import { pickedRepairs } from './intake-prices.js';
import { REPAIR_DOCUMENT_KIND } from './money-document.js';
import type { TicketSummaryRow } from './queries.js';
import { useRepairQuery, type RepairRuntime } from './runtime.js';

/** One repair as it is told apart from the others: its type and its part grade. */
export interface RepairAsked {
  readonly repairType: string;
  readonly grade: string | null;
}

export interface LastPaid {
  readonly ticketNumber: string;
  /** What was really paid: after what was taken off the bill and what went back. */
  readonly amount: number;
  /** When the latest of its payments came in. */
  readonly paidAt: number;
}

const repairsKey = (repairs: readonly RepairAsked[]): string =>
  repairs
    .map((one) => `${one.repairType}|${one.grade ?? ''}`)
    .sort()
    .join('\n');

/** The customer's newest servisan of this phone with exactly these repairs, paid in full. */
export async function lastPaid(
  rt: Pick<RepairRuntime, 'query' | 'money'>,
  asked: {
    readonly customerId: string;
    readonly brand: string;
    readonly model: string;
    readonly repairs: readonly RepairAsked[];
  },
): Promise<LastPaid | null> {
  const wanted = repairsKey(asked.repairs);
  let cursor: string | null = null;
  do {
    const page: {
      readonly rows: readonly TicketSummaryRow[];
      readonly nextCursor: string | null;
    } = await rt.query('listTickets', {
      filter: { customerId: asked.customerId },
      limit: PAST_REPAIRS_LIMIT,
      ...(cursor === null ? {} : { cursor }),
    });
    for (const row of page.rows) {
      if (row.outcome !== 'repaired' || row.location !== 'returned') continue;
      // The catalog's own spelling, letter for letter: a near name can be another phone.
      if (!sameDeviceModel({ brand: row.deviceBrand, model: row.deviceModel }, asked)) continue;
      const [ticket, money] = await Promise.all([
        rt.query('getTicket', { ticketId: row.id }),
        rt.money.query('documentMoney', { kind: REPAIR_DOCUMENT_KIND, id: row.id }),
      ]);
      const detail = ticket.rows[0];
      const bill = money.rows[0];
      if (detail === undefined || detail.claimOfTicketId !== null || bill === undefined) continue;
      const done = detail.repairTypes.map((type) => ({
        repairType: type.item,
        grade: gradeOf(type),
      }));
      if (repairsKey(done) !== wanted || bill.balance !== 0 || bill.paid <= 0) continue;
      const payments = bill.entries.filter(
        (entry) => entry.kind === 'payment_received' && entry.voidedAt === null,
      );
      if (payments.length === 0) continue;
      return {
        ticketNumber: row.ticketNumber,
        amount: bill.paid,
        paidAt: Math.max(...payments.map((entry) => entry.createdAt)),
      };
    }
    cursor = page.nextCursor;
  } while (cursor !== null);
  return null;
}

/** The fact as the screens draw it: what it is, the figure, and which servisan it comes from. */
export interface LastPaidFact {
  readonly title: string;
  readonly amount: string;
  readonly source: string;
}

function factOf(paid: LastPaid): LastPaidFact {
  return {
    title: tn('repair.price.lastPaid'),
    amount: formatMoney(paid.amount),
    source: joinFactsWhole([
      tn('repair.price.lastPaidSame'),
      formatDayInText(paid.paidAt),
      keepCodeWhole(paid.ticketNumber),
    ]),
  };
}

/** The fact for the intake being filled in; null for a new customer, or while nothing matches. */
export function useIntakeLastPaid(
  draft: IntakeDraft,
  options: Pick<IntakeOptionLists, 'repairTypes' | 'grades'>,
): LastPaidFact | null {
  const brand = useSettledValue(draft.device.brand.trim());
  const model = useSettledValue(draft.device.model.trim());
  const customerId = draft.customer.kind === 'existing' ? draft.customer.customerId : null;
  const picked = pickedRepairs(draft, options);
  // A repair whose grade is still to be picked has no price to compare with yet.
  const ready =
    model !== '' && picked.length > 0 && picked.every((one) => !one.graded || one.grade !== null);
  const read = useRepairQuery(
    async (rt) =>
      customerId === null || !ready || !rt.hasPermission(MONEY_PERMISSION.receive)
        ? null
        : lastPaid(rt, { customerId, brand, model, repairs: picked }),
    `intakeLastPaid:${JSON.stringify([customerId, ready, brand, model, repairsKey(picked)])}`,
  );
  return read.status === 'ready' && read.data !== null ? factOf(read.data) : null;
}

/** The same fact for a servisan taken in at Rp 0, while its first price is typed. */
export function useTicketLastPaid(ticketId: string): LastPaidFact | null {
  const read = useRepairQuery(async (rt) => {
    if (!rt.hasPermission(MONEY_PERMISSION.receive)) return null;
    const ticket = (await rt.query('getTicket', { ticketId })).rows[0];
    if (ticket === undefined || ticket.claimOfTicketId !== null) return null;
    if (ticket.quoteTotal > 0 || ticket.repairTypes.length === 0) return null;
    return lastPaid(rt, {
      customerId: ticket.customerId,
      brand: ticket.deviceBrand,
      model: ticket.deviceModel,
      repairs: ticket.repairTypes.map((type) => ({ repairType: type.item, grade: gradeOf(type) })),
    });
  }, `ticketLastPaid:${ticketId}`);
  return read.status === 'ready' && read.data !== null ? factOf(read.data) : null;
}
