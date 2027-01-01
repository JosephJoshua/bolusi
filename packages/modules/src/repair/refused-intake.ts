// "Isi lagi" on an intake the server refused: the intake form as it was saved, from the ops of that
// one step. It keeps the servisan's id, so saving it again is what settles the refusal
// (core `markRefusalsRedone`) and it can be opened only once.
import type { z } from 'zod';

import { storeDayOf, storeDaysSince } from '@bolusi/schemas';

import { CASH_ACCOUNT, MONEY_OP, SYSTEM_ACCOUNT } from '../money/constants.js';
import { NO_METHOD } from '../money/payment-entry.js';

import type { CartDraft } from '../sales/cart-draft.js';

import { REPAIR_OP } from './constants.js';
import { claimIntakeDraft, emptyIntakeDraft, recordedLock, type IntakeDraft } from './flows.js';
import { readyId } from './intake-options.js';
import { ticketOpenedPayload, ticketOpenedPayloadV5 } from './operations.js';
import type { TicketDetailRow } from './queries.js';

/** What "Isi lagi" opens: Terima HP or Jual, filled in. */
export type Refill =
  | { readonly kind: 'intake'; readonly draft: IntakeDraft }
  | { readonly kind: 'sale'; readonly cart: CartDraft };

export interface RefusedIntake {
  readonly ticketId: string;
  /** Every op of the step that opened it, itself included. */
  readonly step: readonly {
    readonly type: string;
    readonly entityId: string;
    readonly payload: Record<string, unknown>;
  }[];
  /** Its customer as this device knows them; null when they were refused with it. */
  readonly customer: {
    readonly id: string;
    readonly name: string;
    readonly phone: string | null;
  } | null;
  /** The servisan it is a warranty claim on; null when it is none, or that one is not here. */
  readonly claimed: TicketDetailRow | null;
  /** Whether this device still has a photo or video, or knows it is on the server. */
  readonly kept: (mediaId: string) => boolean;
  readonly now: number;
}

/** Null when it cannot be filled in again as it was. */
export function refusedIntakeDraft(refused: RefusedIntake): IntakeDraft | null {
  const payloadOf = (type: string) => refused.step.find((op) => op.type === type)?.payload;
  const opened = openedPayload(payloadOf(REPAIR_OP.ticketOpened));
  if (opened === null) return null;
  // Without the servisan it claims on, it would be saved as an ordinary, paid one.
  if (opened.claimOf !== null && refused.claimed === null) return null;
  const registered = payloadOf(REPAIR_OP.customerRegistered);
  const customer = refused.customer;
  if (customer === null && typeof registered?.['name'] !== 'string') return null;
  const paid = payloadOf(MONEY_OP.paymentReceived);
  const technicianId = payloadOf(REPAIR_OP.technicianAssigned)?.['technicianId'];
  return {
    ...emptyIntakeDraft(),
    ticketId: refused.ticketId,
    customer:
      customer === null
        ? {
            kind: 'new',
            name: String(registered?.['name']),
            phone: typeof registered?.['phone'] === 'string' ? registered['phone'] : '',
          }
        : {
            kind: 'existing',
            customerId: customer.id,
            name: customer.name,
            phone: customer.phone,
          },
    device: {
      brand: opened.device.brand,
      model: opened.device.model,
      color: opened.device.color,
      imei: opened.device.imei ?? '',
      ...recordedLock({ devicePasscode: opened.device.passcode }),
    },
    complaint: opened.complaint,
    repairTypes: opened.repairTypes.map((type) => type.item),
    grades: Object.fromEntries(
      opened.repairTypes.flatMap((type) =>
        type.grade === null ? [] : [[type.item, type.grade.item]],
      ),
    ),
    intakeNotes: opened.intakeNotes,
    checks: Object.fromEntries(opened.checklist.map((check) => [check.item, check.state])),
    peripherals: opened.peripherals.map((one) => one.item),
    photos: Object.fromEntries(
      opened.photos.flatMap(({ slot, ref }) => (refused.kept(ref.mediaId) ? [[slot, ref]] : [])),
    ),
    ownershipVideo:
      opened.ownershipVideo !== null && refused.kept(opened.ownershipVideo.mediaId)
        ? opened.ownershipVideo
        : null,
    lines: opened.quoteLines.map(({ kind, description, amount, itemId }) => ({
      kind,
      description,
      amount: Math.abs(amount),
      ...(itemId === null ? {} : { part: { itemId } }),
    })),
    // The list adds nothing to what was charged; the lines it filled are found again by their words.
    unlisted: opened.repairTypes.map(({ item, grade }) => `${item}|${grade?.item ?? ''}`),
    // The day that was promised, counted from today; a day gone by is chosen again.
    ready:
      opened.estimatedReadyAt === null
        ? readyId(null)
        : daysLeft(refused.now, opened.estimatedReadyAt),
    claimOf: refused.claimed === null ? null : claimIntakeDraft(refused.claimed, '').claimOf,
    waiting: payloadOf(REPAIR_OP.customerWaitingSet) !== undefined,
    technicianId: typeof technicianId === 'string' ? technicianId : null,
    ...sourceOf(refused),
    ...downPaymentOf(paid),
  };
}

/** As this app signs it, or as one before lines named the item they sell (v5). */
function openedPayload(payload: unknown): z.infer<typeof ticketOpenedPayload> | null {
  const now = ticketOpenedPayload.safeParse(payload);
  if (now.success) return now.data;
  const before = ticketOpenedPayloadV5.safeParse(payload);
  if (!before.success) return null;
  const quoteLines = before.data.quoteLines.map((line) => ({ ...line, itemId: null }));
  return { ...before.data, quoteLines };
}

function daysLeft(now: number, readyAt: number): string {
  const days = -storeDaysSince(readyAt, storeDayOf(now));
  return days < 0 ? '' : readyId(days);
}

/** The booking or the other store's phone it was opened for. */
function sourceOf({ step }: RefusedIntake): Partial<IntakeDraft> {
  return Object.assign(
    {},
    ...step.map(({ type, payload, entityId }) => {
      if (type === REPAIR_OP.bookingArrived) return { bookingId: entityId };
      if (type === REPAIR_OP.storeJobTaken) {
        return { storeJob: { id: entityId, fromStoreId: String(payload['fromStoreId']) } };
      }
      return {};
    }),
  ) as Partial<IntakeDraft>;
}

/** The DP that was taken with it. The customer's Titipan is picked again: it may be spent since. */
function downPaymentOf(paid: Record<string, unknown> | undefined): Partial<IntakeDraft> {
  const amount = paid?.['amount'];
  if (typeof amount !== 'number') return {};
  const account = String(paid?.['account'] ?? CASH_ACCOUNT);
  const reference = paid?.['reference'];
  return {
    downPayment: String(amount),
    downPaymentAccount:
      account === SYSTEM_ACCOUNT.customerDeposits
        ? NO_METHOD
        : account.startsWith('account:')
          ? account
          : CASH_ACCOUNT,
    downPaymentReference: typeof reference === 'string' ? reference : '',
  };
}
