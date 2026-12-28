// What a customer's status page shows for one servisan (product-scope.md, "Customers follow their
// repair online"), read from the server's records. Dialect-neutral like the rules, though only the
// server runs it: the page reads what the store has synced, so it is as fresh as the last sync.
//
// The servisan is found by its status link code before this runs (the server's definer lookup), so
// every read here is pinned to that servisan's store.
import type { Kysely } from 'kysely';

import {
  STATUS_PAGE_GRACE_MS,
  type PublicRepairStatus,
  type RepairStatusStep,
} from '@bolusi/schemas';

import type { MoneyDatabase } from '../money/schema.js';
import { paidOnDocumentSql, reducedOnDocumentSql } from '../money/queries.js';
import {
  REPAIR_OP,
  type DeviceLocation,
  type RepairOutcome,
  type UnrepairableReason,
} from './constants.js';
import { customerTicketStatus, pricesOpen } from './flows.js';
import { warrantyUntil, type RecordedRepairType } from './intake-options.js';
import { REPAIR_DOCUMENT_KIND, ticketCharge } from './money-document.js';
import type { RepairDatabase } from './schema.js';
import { readyToCollect, standingOf, stepAllowed } from './machine.js';
import { notFoundCheck } from './queries.js';

type Db = Kysely<RepairDatabase & MoneyDatabase>;

/** The history events a customer sees, as the step each one moved the servisan to. */
const STEP_OF_EVENT: Readonly<Record<string, RepairStatusStep>> = {
  [REPAIR_OP.ticketOpened]: 'received',
  [REPAIR_OP.workStarted]: 'in_repair',
  // Repaired elsewhere is still this store's repair to its customer.
  [REPAIR_OP.deviceSentOut]: 'in_repair',
  [REPAIR_OP.workPaused]: 'waiting_for_parts',
  [REPAIR_OP.markedRepaired]: 'repaired',
  [REPAIR_OP.ticketCancelled]: 'cancelled',
  [REPAIR_OP.unrepairableMarked]: 'unrepairable',
  [REPAIR_OP.deviceReturned]: 'returned',
  [REPAIR_OP.deviceReleased]: 'released',
  [REPAIR_OP.deviceLost]: 'lost',
};

/** Postgres hands `bigint` columns back as strings. */
const num = (value: number | string): number => Number(value);
const numOrNull = (value: number | string | null): number | null =>
  value === null ? null : Number(value);

/**
 * When the page stops showing the servisan: a while after its warranty ends, or after the phone went
 * home when it has none. Null while the phone is in the store. Pass no repair types for a servisan
 * that has no warranty (cancelled).
 */
export function statusPageEndsAt(
  repairTypes: readonly Pick<RecordedRepairType, 'warrantyDays'>[],
  returnedAt: number | null,
): number | null {
  if (returnedAt === null) return null;
  return (warrantyUntil(repairTypes, returnedAt) ?? returnedAt) + STATUS_PAGE_GRACE_MS;
}

/** A phone let go of (Lepas HP) or lost: the page ends a while after that, as with no warranty. */
function closedPageEndsAt(
  ticket: { readonly location: string; readonly updatedAt: number | string },
  events: readonly { readonly kind: string; readonly at: number | string }[],
): number | null {
  if (ticket.location !== 'released' && ticket.location !== 'lost') return null;
  const closing = events
    .filter(
      (event) => event.kind === REPAIR_OP.deviceReleased || event.kind === REPAIR_OP.deviceLost,
    )
    .at(-1);
  return num(closing?.at ?? ticket.updatedAt) + STATUS_PAGE_GRACE_MS;
}

/**
 * Whether the customer may answer a waiting price change on their status page: a rise on a
 * servisan still open in the store, not a warranty claim. A lower price is the store's own call
 * (it needs the discount right), and a claim's charge needs an owner; those the store settles.
 */
export function customerAnswersPrice(
  ticket: {
    readonly outcome: string;
    readonly location: string;
    readonly outAt: number | string | null;
    readonly claimOfTicketId: string | null;
  },
  line: { readonly amount: number },
): boolean {
  // A price is decided while the servisan is open, as its rule holds it (machine.ts).
  return (
    line.amount > 0 && stepAllowed('price', standingOf(ticket)) && ticket.claimOfTicketId === null
  );
}

/**
 * What a plain-words explanation for the customer is written from (docs/ai.md, "Status page
 * explanation"): the technician's latest note for where the servisan stands. Server only, never
 * sent to the page as it is.
 */
export interface StatusNoteSource {
  readonly step: 'waiting_for_parts' | 'repaired';
  /** Brand and model. */
  readonly device: string;
  /** The repair types as recorded: the owner's own label, else the built-in id. */
  readonly repairs: readonly string[];
  readonly note: string;
  /** The part awaited, by the name it showed; null for none named. */
  readonly part: string | null;
}

/** The event whose note says why the servisan stands at `step`. */
const NOTE_EVENT = {
  waiting_for_parts: REPAIR_OP.workPaused,
  repaired: REPAIR_OP.markedRepaired,
} as const;

/** The note to explain: the latest one of the step the servisan stands at, when it says anything. */
export function statusNoteSource(
  status: Pick<PublicRepairStatus, 'status' | 'device' | 'repairTypes'>,
  events: readonly { readonly kind: string; readonly detailJson: string }[],
): StatusNoteSource | null {
  // A phone gone home repaired keeps what was done to it.
  const step =
    status.status === 'returned' && events.some((e) => e.kind === REPAIR_OP.markedRepaired)
      ? 'repaired'
      : status.status;
  if (step !== 'waiting_for_parts' && step !== 'repaired') return null;
  const event = events.filter((one) => one.kind === NOTE_EVENT[step]).at(-1);
  if (event === undefined) return null;
  const detail = JSON.parse(event.detailJson) as { note?: unknown; part?: { name?: unknown } };
  const note = typeof detail.note === 'string' ? detail.note.trim() : '';
  const part = typeof detail.part?.name === 'string' ? detail.part.name.trim() : '';
  if (note === '' && part === '') return null;
  return {
    step,
    device: status.device,
    repairs: status.repairTypes.map((type) => type.label ?? type.item),
    note,
    part: part === '' ? null : part,
  };
}

export type CustomerStatusRead =
  | {
      readonly kind: 'found';
      readonly status: PublicRepairStatus;
      /** The note an explanation may be written from; null when there is none to explain. */
      readonly note: StatusNoteSource | null;
    }
  | { readonly kind: 'ended' }
  | { readonly kind: 'missing' };

/**
 * The customer's view of one servisan, or why there is none. `storeName` is the store's own name,
 * shown when the owner has not set another for the slips.
 */
export async function readCustomerStatus(
  db: Db,
  lookup: { readonly tenantId: string; readonly storeId: string; readonly ticketId: string },
  storeName: string,
  now: number,
): Promise<CustomerStatusRead> {
  const ticket = await db
    .selectFrom('repairTickets')
    .select([
      'ticketNumber',
      'customerId',
      'deviceBrand',
      'deviceModel',
      'outcome',
      'location',
      'outAt',
      'quoteTotal',
      'cancelFee',
      'unrepairableReason',
      'estimatedReadyAt',
      'returnedAt',
      'repairTypesJson',
      'claimOfTicketId',
      'updatedAt',
      paidOnDocumentSql(REPAIR_DOCUMENT_KIND, 'repairTickets.id', 'repairTickets.storeId').as(
        'paid',
      ),
      reducedOnDocumentSql(REPAIR_DOCUMENT_KIND, 'repairTickets.id', 'repairTickets.storeId').as(
        'reduced',
      ),
    ])
    .where('id', '=', lookup.ticketId)
    .where('tenantId', '=', lookup.tenantId)
    .where('storeId', '=', lookup.storeId)
    .executeTakeFirst();
  if (ticket === undefined) return { kind: 'missing' };

  const repairTypes = JSON.parse(ticket.repairTypesJson) as RecordedRepairType[];
  // A handover an owner took back leaves the first handover's time on the record (the warranty
  // counts from it once the phone goes home again), but the phone is in the store.
  const returnedAt = ticket.location === 'in_store' ? null : numOrNull(ticket.returnedAt);
  // Only a repaired phone carries a warranty that keeps the page up.
  const endsAt = statusPageEndsAt(ticket.outcome === 'repaired' ? repairTypes : [], returnedAt);
  if (endsAt !== null && now > endsAt) return { kind: 'ended' };

  const [events, proposals, settings, check, claim] = await Promise.all([
    db
      .selectFrom('repairTicketEvents')
      .select(['id', 'kind', 'at', 'detailJson'])
      .where('ticketId', '=', lookup.ticketId)
      .where('storeId', '=', lookup.storeId)
      .orderBy('at')
      .orderBy('id')
      .execute(),
    db
      .selectFrom('repairQuoteLines')
      .select(['id', 'description', 'amount', 'choiceId'])
      .where('ticketId', '=', lookup.ticketId)
      .where('storeId', '=', lookup.storeId)
      .where('status', '=', 'proposed')
      .orderBy('createdAt')
      .orderBy('id')
      .execute(),
    db
      .selectFrom('repairStorePrintSettings')
      .select(['name', 'address', 'phone'])
      .where('storeId', '=', lookup.storeId)
      .executeTakeFirst(),
    db
      .selectFrom('repairTickets as t')
      .select((eb) => notFoundCheck(eb, lookup.storeId).as('missingSince'))
      .where('t.id', '=', lookup.ticketId)
      .executeTakeFirst(),
    // The same phone, back under this servisan's warranty: the customer's own claim, so its page
    // shows nothing of anyone else's.
    db
      .selectFrom('repairTickets')
      .select('statusCode')
      .where('claimOfTicketId', '=', lookup.ticketId)
      .where('tenantId', '=', lookup.tenantId)
      .where('storeId', '=', lookup.storeId)
      .where('customerId', '=', ticket.customerId)
      .where('location', '=', 'in_store')
      .where('statusCode', 'is not', null)
      .orderBy('createdAt', 'desc')
      .orderBy('id', 'desc')
      .executeTakeFirst(),
  ]);

  const closedEndsAt = closedPageEndsAt(ticket, events);
  if (closedEndsAt !== null && now > closedEndsAt) return { kind: 'ended' };

  // A slip taken back never happened, as far as the customer is concerned.
  const undone = new Set(
    events
      .filter((event) => event.kind === REPAIR_OP.changeReverted)
      .flatMap((event) => (JSON.parse(event.detailJson) as { undoes: string[] }).undoes),
  );
  // A handover an owner took back: the phone never left, so its step goes too. Each undo takes back
  // one handover, whatever order they fold in (applier.ts `settleHandover`): the latest ones.
  const handovers = events.filter((event) => event.kind === REPAIR_OP.deviceReturned);
  const reversals = events.filter((event) => event.kind === REPAIR_OP.handoverReversed).length;
  for (const handover of handovers.slice(Math.max(0, handovers.length - reversals))) {
    undone.add(handover.id);
  }
  const steps: { step: RepairStatusStep; at: number }[] = [];
  for (const event of events) {
    if (undone.has(event.id)) continue;
    // A cancel taken back (Buka lagi) returns to where the servisan stood before it.
    const step =
      event.kind === REPAIR_OP.ticketReopened
        ? (JSON.parse(event.detailJson) as { outcome: RepairStatusStep }).outcome
        : STEP_OF_EVENT[event.kind];
    if (step === undefined || steps[steps.length - 1]?.step === step) continue;
    steps.push({ step, at: num(event.at) });
  }

  // Before a repair's outcome is settled its bill is the agreed price so far; what an owner took off
  // the charge since is off the bill, as the store's own screens show it (flows.ts amountOwed).
  const charge = ticketCharge(ticket);
  const bill =
    (charge === null ? num(ticket.quoteTotal) : charge.amount) - num(ticket.reduced ?? 0);
  const status: PublicRepairStatus = {
    store: {
      name: settings?.name ?? storeName,
      address: settings?.address ?? '',
      phone: settings?.phone ?? '',
    },
    ticketNumber: ticket.ticketNumber,
    device: [ticket.deviceBrand, ticket.deviceModel].filter((part) => part.trim() !== '').join(' '),
    status: customerTicketStatus({
      outcome: ticket.outcome as RepairOutcome,
      location: ticket.location as DeviceLocation,
      unrepairableReason: ticket.unrepairableReason as UnrepairableReason | null,
    }),
    steps,
    unrepairableReason: ticket.unrepairableReason as UnrepairableReason | null,
    warrantyClaim: ticket.claimOfTicketId !== null,
    contactFirst: readyToCollect(standingOf(ticket)) && check?.missingSince != null,
    claimCode: ticket.location === 'returned' ? (claim?.statusCode ?? null) : null,
    estimatedReadyAt: numOrNull(ticket.estimatedReadyAt),
    money: {
      total: bill,
      paid: num(ticket.paid ?? 0),
    },
    pendingPrices: (pricesOpen({
      outcome: ticket.outcome as RepairOutcome,
      location: ticket.location as DeviceLocation,
    })
      ? proposals
      : []
    ).map((line) => ({
      lineId: line.id,
      description: line.description,
      amount: num(line.amount),
      customerAnswers: customerAnswersPrice(ticket, { amount: num(line.amount) }),
      choice: line.choiceId,
    })),
    repairTypes: repairTypes.map(({ item, label, warrantyDays, grade }) => ({
      item,
      label,
      warrantyDays,
      grade: grade ?? null,
    })),
    returnedAt,
    updatedAt: num(ticket.updatedAt),
  };
  return { kind: 'found', status, note: statusNoteSource(status, events) };
}

/** What the server signs for a customer's answer to a waiting price change, or why it cannot. */
export type CustomerPriceAnswer =
  | {
      readonly kind: 'write';
      readonly type: string;
      readonly schemaVersion: number;
      readonly payload: Record<string, unknown>;
      /** Who to tell: whoever asked for the change, and the servisan's technician. */
      readonly tell: readonly string[];
    }
  /** No such change on this servisan. */
  | { readonly kind: 'missing' }
  /** Already agreed or declined, or the servisan moved on: the page shows how it stands now. */
  | { readonly kind: 'decided' }
  /** A change the store settles with the customer itself (`customerAnswersPrice`). */
  | { readonly kind: 'storeDecides' };

/**
 * The customer's yes or no to one waiting price change, as the op the in-store path records: a yes
 * applies the change as agreed by the customer (`repair.quote_changed` from the proposal), a no
 * declines it. The server signs it; the change's own rule still judges it there.
 */
export async function customerPriceAnswer(
  db: Db,
  lookup: { readonly tenantId: string; readonly storeId: string; readonly ticketId: string },
  lineId: string,
  answer: 'agree' | 'decline',
): Promise<CustomerPriceAnswer> {
  const [ticket, line] = await Promise.all([
    db
      .selectFrom('repairTickets')
      .select(['outcome', 'location', 'outAt', 'claimOfTicketId', 'technicianId'])
      .where('id', '=', lookup.ticketId)
      .where('tenantId', '=', lookup.tenantId)
      .where('storeId', '=', lookup.storeId)
      .executeTakeFirst(),
    db
      .selectFrom('repairQuoteLines')
      .select(['id', 'kind', 'description', 'amount', 'status', 'reason', 'createdBy'])
      .where('id', '=', lineId)
      .where('ticketId', '=', lookup.ticketId)
      .where('storeId', '=', lookup.storeId)
      .executeTakeFirst(),
  ]);
  if (ticket === undefined || line === undefined) return { kind: 'missing' };
  if (line.status !== 'proposed') return { kind: 'decided' };
  const amount = num(line.amount);
  if (!customerAnswersPrice(ticket, { amount })) {
    return stepAllowed('price', standingOf(ticket))
      ? { kind: 'storeDecides' }
      : { kind: 'decided' };
  }
  const tell = [...new Set([line.createdBy, ticket.technicianId])].filter(
    (id): id is string => id !== null,
  );
  return answer === 'agree'
    ? {
        kind: 'write',
        type: REPAIR_OP.quoteChanged,
        schemaVersion: 2,
        payload: {
          lineId: line.id,
          kind: line.kind,
          description: line.description,
          amount,
          reason: line.reason ?? line.description,
          customerAgreed: true,
          fromProposal: true,
          waitsForCustomer: false,
        },
        tell,
      }
    : {
        kind: 'write',
        type: REPAIR_OP.quoteProposalDeclined,
        schemaVersion: 1,
        payload: { lineId: line.id, note: '' },
        tell,
      };
}
