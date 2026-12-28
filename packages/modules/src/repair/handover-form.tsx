// Handing a phone back, the same on the phone and the PC: what is left to pay and how, the
// checklist, whether an owner must do a free handover, and the handover itself once the photo,
// the signature, the payment and the checklist are in. Each app only draws the form.
import type { MediaRef } from '@bolusi/schemas';

import { useChangeCheck } from '../money/change-check.js';
import { useOpenFirst } from '../money/open-first.js';
import { useActionRunner } from '../screen-kit/index.js';

import { REPAIR_PERMISSION } from './constants.js';
import { amountOwed, ticketBalance, type HandoverDraft } from './flows.js';
import { freeHandoverHintKey, useFreeHandover, type FreeHandover } from './free-handover.js';
import { tn, type RepairKey } from './i18n.js';
import { useHandoverChecks } from './handover-checks.js';
import { payLaterHintKey, useHandoverPayment, type HandoverPayment } from './handover-payment.js';
import type { TicketDetailRow } from './queries.js';
import { freeHandoverNeedsOwner } from './rules.js';
import {
  useCustomerDeposit,
  usePaymentAccounts,
  useRepairDrawerHere,
  useRepairRuntime,
  useTicketQris,
} from './runtime.js';

/** What the handover reads off the servisan: its bill, what was paid, and what the checks cover. */
export type HandoverTicket = Pick<
  TicketDetailRow,
  | 'location'
  | 'customerId'
  | 'customerPhone'
  | 'outcome'
  | 'location'
  | 'peripherals'
  | 'unrepairableReason'
  | 'quoteTotal'
  | 'cancelFee'
  | 'reduced'
  | 'downPayment'
  | 'paymentsReadable'
  | 'refunds'
  | 'claimOfTicketId'
  | 'ticketNumber'
  | 'customerName'
  | 'forStore'
>;

/** Whose signature the handover asks for: the customer's, or of the other person taking the phone. */
export function handoverSignatureLabel(collectedBy: string | null): string {
  return tn(collectedBy === null ? 'repair.handover.signature' : 'repair.handover.takerSignature');
}

/**
 * Why a handover cannot finish yet, in the order the form asks: the owner, a QR already shown, an
 * answer being waited for, the checks, the payment, who takes it, then whichever of the photo and the signature is still missing.
 */
export function handoverHint(state: {
  readonly ownerNeeded: boolean;
  readonly free: Pick<FreeHandover, 'access' | 'reason'>;
  readonly payment: Pick<HandoverPayment, 'settled' | 'access' | 'unpaid' | 'qris' | 'entry'>;
  readonly checksBlock: boolean;
  readonly collectedBy: string | null;
  readonly photo: MediaRef | null;
  readonly signature: MediaRef | null;
}): RepairKey {
  const { ownerNeeded, free, payment, checksBlock, collectedBy, photo, signature } = state;
  if (ownerNeeded) return freeHandoverHintKey(free);
  if (payment.qris.pending > 0) return 'repair.hint.handoverQris';
  if (payment.unpaid && payment.access.kind === 'waiting') return payLaterHintKey(payment);
  if (checksBlock) return 'repair.hint.handoverChecks';
  if (!payment.settled) return payLaterHintKey(payment);
  if (collectedBy?.trim() === '') return 'repair.hint.collectedBy';
  if (photo === null && signature === null) return 'repair.hint.handover';
  return photo === null ? 'repair.hint.handoverPhoto' : 'repair.hint.handoverSignature';
}

/** The part of the handover page its line is about, for the way there; null when none is. */
export type HandoverPart = 'free' | 'checks' | 'payment' | 'taker' | 'proof';

const HINT_PART: Partial<Record<RepairKey, HandoverPart>> = {
  'repair.hint.freeAsk': 'free',
  'repair.hint.freeAskNow': 'free',
  'repair.hint.handoverChecks': 'checks',
  'repair.hint.handoverQrOpen': 'payment',
  'repair.hint.handoverPick': 'payment',
  'repair.hint.handoverPayment': 'payment',
  'repair.hint.payLaterAsk': 'payment',
  'repair.hint.reason': 'payment',
  'repair.hint.collectedBy': 'taker',
  'repair.hint.handover': 'proof',
  'repair.hint.handoverPhoto': 'proof',
  'repair.hint.handoverSignature': 'proof',
};

export function handoverHintPart(hint: RepairKey): HandoverPart | null {
  return HINT_PART[hint] ?? null;
}

/**
 * `ticket` is undefined while it loads. `restored` is a kept handover being picked up again, whose
 * payment and ticks come back as they were.
 */
export function useHandoverForm(
  ticketId: string,
  ticket: HandoverTicket | undefined,
  form: {
    readonly photo: MediaRef | null;
    readonly signature: MediaRef | null;
    readonly note: string;
    /** Who takes the phone when not its customer; null while nobody said so. */
    readonly collectedBy: string | null;
    readonly now: () => number;
  },
  onDone: () => void,
  restored: HandoverDraft | null = null,
) {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  const { photo, signature, note, collectedBy } = form;
  // Until the store's methods load, a method picked earlier would read as cash.
  const loadedAccounts = usePaymentAccounts();
  const accounts = loadedAccounts ?? [];
  const balance = (ticket === undefined ? null : ticketBalance(ticket)) ?? {
    kind: 'due' as const,
    // Whoever may not read what was paid still settles the whole bill, never nothing.
    amount: ticket === undefined || ticket.paymentsReadable ? 0 : amountOwed(ticket),
  };
  const due = balance.kind === 'due' ? balance.amount : 0;
  const qris = useTicketQris(ticketId, ticket?.ticketNumber ?? null);
  const payment = useHandoverPayment(
    ticketId,
    due,
    accounts,
    qris,
    useCustomerDeposit(ticket?.customerId ?? null),
    restored?.payment,
    ticket === undefined || ticket.forStore === null ? null : ticket.customerName,
    ticket === undefined ? null : { id: ticket.customerId, now: form.now },
  );
  const checks = useHandoverChecks(ticket, restored?.ticked);
  const free = useFreeHandover(ticketId);
  // A free repair is an owner's call: theirs, or one they approved for it as it stands.
  const freeAsked =
    ticket !== undefined &&
    freeHandoverNeedsOwner(ticket) &&
    !runtime.hasPermission(REPAIR_PERMISSION.warrantyException);
  const ownerNeeded = freeAsked && free.access.kind !== 'permitted';
  const ready =
    !ownerNeeded &&
    photo !== null &&
    signature !== null &&
    payment.settled &&
    loadedAccounts !== null &&
    checks.ready(note) &&
    collectedBy?.trim() !== '';

  const hint = handoverHint({
    ownerNeeded,
    free,
    payment,
    checksBlock: checks.loaded && !checks.ready(note),
    collectedBy,
    photo,
    signature,
  });

  const changeCheck = useChangeCheck();
  const drawer = useRepairDrawerHere();
  const submit = (): void => {
    if (!ready || photo === null || signature === null) return;
    const { payments = [] } = payment.input;
    const byCash = payments.some((paid) => paid.account === drawer.ref);
    const save = (): void => {
      void runner
        .run(() =>
          runtime.run('returnDevice', {
            ticketId,
            handoverPhoto: photo,
            signature,
            note,
            collectedBy,
            checklist: [...checks.lines],
            ...payment.input,
          }),
        )
        .then((result) => {
          if (result === undefined) return;
          const moved = [...payments.map((paid) => paid.account), ...result.refundedFrom];
          if (moved.includes(drawer.ref)) drawer.open();
          onDone();
        });
    };
    openFirst(byCash, () => changeCheck.guard(payments, save));
  };
  const openFirst = useOpenFirst(submit);

  return {
    runner,
    accounts,
    balance,
    /** What is left to pay now; 0 when nothing is or money goes back. */
    due,
    qris,
    payment,
    checks,
    ownerNeeded,
    /** The free handover's asking part, shown while it is an owner's call. */
    free: freeAsked ? free : null,
    ready,
    /** Why it cannot be handed over yet, for the footer while it is not ready. */
    hint,
    /** Something was entered that leaving would lose. */
    touched:
      photo !== null ||
      signature !== null ||
      note.trim() !== '' ||
      (collectedBy ?? '').trim() !== '' ||
      payment.touched ||
      checks.touched,
    changeCheck,
    submit,
  };
}
