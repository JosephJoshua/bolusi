// The technician's and the counter's small ticket steps, the same on the phone and the PC: before
// photos to start work, after photos (and a note) to mark it repaired, waiting for parts, and an
// owner taking back a handover recorded by mistake. Each app only draws the form.
import { formatMoney, formatPhone } from '@bolusi/i18n';
import type { MediaRef } from '@bolusi/schemas';
import { useState } from 'react';

import { APPROVAL_PERMISSION } from '../approvals/constants.js';
import { ta } from '../approvals/i18n.js';
import { INVENTORY_PERMISSION } from '../inventory/constants.js';
import { useActionRunner, type ActionRunner, type CapturedSignature } from '../screen-kit/index.js';

import { useClaimReasonPick } from './claim-reason-pick.js';
import {
  REPAIR_APPROVAL_KIND,
  REPAIR_PERMISSION,
  REPAIR_TICKET_ENTITY,
  type UnrepairableReason,
  type WorkPhotoStage,
} from './constants.js';
import { phoneInvalid } from './contact.js';
import { phoneText, reopenTarget } from './flows.js';
import { tn, type RepairKey } from './i18n.js';
import { REPAIR_DOCUMENT_KIND } from './money-document.js';
import { statusLabel, storeJobBill } from './labels.js';
import { useOutsidePrice } from './outside-pay.js';
import { unrepairableFee, type TicketDetailRow } from './queries.js';
import { useCancelFees, useRepairQuery, useRepairRuntime } from './runtime.js';
import { useOtherShops } from './store-jobs-view.js';
import type { StoreJobOut } from './store-jobs.js';

/** What each work-photo step is called and asks for. */
export const WORK_STAGE_COPY: Readonly<
  Record<WorkPhotoStage, { title: RepairKey; hint: RepairKey; shot: RepairKey; submit: RepairKey }>
> = {
  before: {
    title: 'repair.work.beforeTitle',
    hint: 'repair.work.beforeHint',
    shot: 'repair.work.beforeShot',
    submit: 'repair.action.start',
  },
  after: {
    title: 'repair.work.afterTitle',
    hint: 'repair.work.afterHint',
    shot: 'repair.work.afterShot',
    submit: 'repair.action.markRepaired',
  },
};

const UNREPAIRABLE_ASKS = {
  reason: 'repair.unrepairable.needsReason',
  note: 'repair.unrepairable.needsNote',
  photo: 'repair.hint.photo',
} as const satisfies Record<string, RepairKey>;

const RELEASE_ASKS = {
  reason: 'repair.hint.reason',
  photo: 'repair.release.photoNeeded',
  signature: 'repair.hint.handoverSignature',
} as const satisfies Record<string, RepairKey>;

const SEND_OUT_ASKS = {
  store: 'repair.storeJob.needsStore',
  name: 'repair.outside.needsName',
  phone: 'repair.problem.customerPhone',
  photo: 'repair.release.photoNeeded',
} as const satisfies Record<string, RepairKey>;

/** A claim's finish first asks why the phone came back, so it is not only the photos. */
const CLAIM_AFTER_COPY = {
  ...WORK_STAGE_COPY.after,
  title: 'repair.action.markRepaired',
  hint: 'repair.work.afterClaimHint',
} as const satisfies (typeof WORK_STAGE_COPY)['after'];

/** The photos with one taken: in place of the one it retakes, or after the last. */
export function withPhotoAt(
  photos: readonly MediaRef[],
  index: number,
  taken: MediaRef,
): readonly MediaRef[] {
  return index < photos.length
    ? photos.map((photo, i) => (i === index ? taken : photo))
    : [...photos, taken];
}

/** At least one photo is required either way (owner decision, 2026-10-25), and a claim's reason. */
export function useWorkPhotos(
  ticketId: string,
  stage: WorkPhotoStage,
  /** The servisan this warranty claim is on: finishing it also says why the phone came back. */
  claimOf: string | null,
  onDone: () => void,
) {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  const [photos, setPhotos] = useState<readonly MediaRef[]>([]);
  const [note, setNote] = useState('');
  const asksReason = stage === 'after' && claimOf !== null;
  const claimReason = useClaimReasonPick(ticketId, asksReason ? claimOf : null);
  const missing =
    (asksReason ? claimReason.missing : null) ??
    (photos.length === 0 ? tn('repair.hint.photo') : null);
  const submit = (): void => {
    if (missing !== null) return;
    void runner
      .run(() =>
        stage === 'before'
          ? runtime.run('startWork', { ticketId, beforePhotos: [...photos] })
          : runtime.run('markRepaired', {
              ticketId,
              afterPhotos: [...photos],
              note,
              claimReason: asksReason ? claimReason.answer : null,
            }),
      )
      .then((result) => {
        if (result !== undefined) onDone();
      });
  };
  return {
    runner,
    photos,
    setPhotos,
    note,
    setNote,
    /** Null when nothing is asked. */
    claimReason: asksReason ? claimReason : null,
    /** What is still to do before it can be saved, for the button; null once ready. */
    missing,
    copy: asksReason ? CLAIM_AFTER_COPY : WORK_STAGE_COPY[stage],
    dirty: photos.length > 0 || note.trim() !== '' || (asksReason && claimReason.dirty),
    submit,
  };
}

/**
 * The parts still out on a servisan, said before a step that ends it, since only an owner can return
 * them after. Null when none are, or for someone who does not read the store's Barang.
 */
export function usePartsOut(ticketId: string): string | null {
  const parts = useRepairQuery(async ({ inventory }) => {
    if (inventory?.hasPermission(INVENTORY_PERMISSION.read) !== true) return [];
    const used = await inventory.query('partsForUse', {
      useKind: REPAIR_TICKET_ENTITY,
      useId: ticketId,
    });
    return (used.rows[0]?.parts ?? []).filter((part) => part.out > 0);
  }, `partsOut:${ticketId}`);
  const out = parts.status === 'ready' ? parts.data : [];
  return out.length === 0
    ? null
    : tn('repair.unrepairable.partsOut', {
        parts: out.map((part) => `${part.name}\u00a0×${String(part.out)}`).join(', '),
      });
}

/** What the step reads of the servisan it ends. */
type UnrepairableTicket = Pick<TicketDetailRow, 'id' | 'claimOfTicketId' | 'quoteTotal'>;

/**
 * Tidak bisa diperbaiki: why, with a photo, at the store's own fee, which the technician sees but
 * cannot change. Parts still out on it are named first, since only an owner can return them after.
 */
export function useMarkUnrepairable(ticket: UnrepairableTicket, onDone: () => void) {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  const [reason, setReason] = useState<UnrepairableReason | null>(null);
  const [photos, setPhotos] = useState<readonly MediaRef[]>([]);
  const [note, setNote] = useState('');
  const fees = useCancelFees(0);
  const partsOut = usePartsOut(ticket.id);
  const noteNeeded = reason === 'other';
  const asks =
    reason === null
      ? 'reason'
      : noteNeeded && note.trim() === ''
        ? 'note'
        : photos.length === 0
          ? 'photo'
          : null;
  const missing = asks === null ? null : tn(UNREPAIRABLE_ASKS[asks]);
  const fee = fees.status === 'ready' ? unrepairableFee(ticket, fees.data) : null;
  const submit = (): void => {
    if (missing !== null || reason === null) return;
    void runner
      .run(() =>
        runtime.run('markUnrepairable', {
          ticketId: ticket.id,
          photos: [...photos],
          reason,
          note,
        }),
      )
      .then((result) => {
        if (result !== undefined) onDone();
      });
  };
  return {
    runner,
    reason,
    setReason,
    photos,
    setPhotos,
    note,
    setNote,
    noteNeeded,
    noteLabel: tn(noteNeeded ? 'repair.unrepairable.noteNeeded' : 'repair.unrepairable.note'),
    /** What the customer pays at pickup; null until the store's fee is read. */
    charges:
      fee === null
        ? null
        : fee === 0
          ? tn('repair.cancel.consequenceFree')
          : tn('repair.unrepairable.charges', { amount: formatMoney(fee) }),
    partsOut,
    /** The part `missing` is about. */
    asks,
    missing,
    dirty: reason !== null || photos.length > 0 || note.trim() !== '',
    submit,
  };
}

/** A part from the store's Barang that a servisan waits for, as it was picked. */
export interface PickedPart {
  readonly itemId: string;
  readonly name: string;
}

/**
 * Parked waiting for parts, with what is awaited and, for whoever reads the store's Barang, the part
 * itself: its technician is told when it comes into stock.
 */
export function useWaitForParts(ticketId: string, onDone: () => void) {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  const [note, setNote] = useState('');
  const [part, setPart] = useState<PickedPart | null>(null);
  const canPickPart = runtime.inventory?.hasPermission(INVENTORY_PERMISSION.read) === true;
  const submit = (): void => {
    void runner
      .run(() => runtime.run('markWaitingForParts', { ticketId, note, part }))
      .then((result) => {
        if (result !== undefined) onDone();
      });
  };
  return {
    runner,
    note,
    setNote,
    part,
    setPart,
    canPickPart,
    dirty: note.trim() !== '' || part !== null,
    submit,
  };
}

/** The phone is in the store again. A reason is required. */
export function useUndoHandover(ticketId: string, onDone: () => void, onAsked: () => void) {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  const [reason, setReason] = useState('');
  const complete = reason.trim() !== '';
  // A limited role (a manager) takes back only a bill within their cancel limit, else asks. Live,
  // so a charge that syncs in while the step is open moves the answer with it.
  const limit = runtime.limitOf(REPAIR_PERMISSION.cancel);
  const limited = limit !== null && runtime.approvals.hasPermission(APPROVAL_PERMISSION.use);
  const money = useRepairQuery(
    async (rt) =>
      limited
        ? ((await rt.money.query('documentMoney', { kind: REPAIR_DOCUMENT_KIND, id: ticketId }))
            .rows[0] ?? null)
        : null,
    `undoHandoverMoney:${ticketId}:${String(limited)}`,
  );
  const billed =
    money.status === 'ready' && money.data !== null ? money.data.charged - money.data.reduced : 0;
  const asking = limited && billed > (limit ?? 0);
  const submit = (): void => {
    if (!complete) return;
    const input = { ticketId, reason };
    void runner
      .run<unknown>(() =>
        asking
          ? runtime.approvals.run('requestApproval', {
              kind: REPAIR_APPROVAL_KIND.undoHandover,
              input,
              reason,
            })
          : runtime.run('undoHandover', input),
      )
      .then((result) => {
        if (result !== undefined) (asking ? onAsked : onDone)();
      });
  };
  return {
    runner,
    reason,
    setReason,
    complete,
    submit,
    asking,
    askedBecause: asking ? tn('repair.approval.overLimit') : null,
    submitLabel: asking ? ta('approvals.action.ask') : tn('repair.action.undoHandover'),
  };
}

/**
 * Lepas HP (owners): let go of a finished phone nobody collected, with why and a photo of it as it
 * leaves the shelf. `givenUp`: its customer gives it to the shop and signs for it, which is why.
 */
export function useReleaseDevice(ticketId: string, givenUp: boolean, onDone: () => void) {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  const [reason, setReason] = useState('');
  const [photo, setPhoto] = useState<MediaRef | null>(null);
  const [signature, setSignature] = useState<CapturedSignature | null>(null);
  const why = givenUp ? tn('repair.release.givenReason') : reason;
  const asks =
    why.trim() === ''
      ? 'reason'
      : photo === null
        ? 'photo'
        : givenUp && signature === null
          ? 'signature'
          : null;
  const missing = asks === null ? null : tn(RELEASE_ASKS[asks]);
  const complete = missing === null;
  const submit = (): void => {
    if (!complete || photo === null) return;
    void runner
      .run(() =>
        runtime.run('releaseDevice', {
          ticketId,
          reason: why,
          photo,
          signature: signature?.mediaRef ?? null,
          signaturePaper: signature?.paper ?? null,
        }),
      )
      .then((result) => {
        if (result !== undefined) onDone();
      });
  };
  return {
    runner,
    reason,
    setReason,
    photo,
    setPhoto,
    signature,
    setSignature,
    /** The part `missing` is about. */
    asks,
    missing,
    complete,
    dirty: reason.trim() !== '' || photo !== null || signature !== null,
    submit,
  };
}

/**
 * Servis di luar: who takes the phone (one of those it was sent to before, or a new name), the
 * number to reach them on, and a photo of the phone as it leaves.
 */
export function useSendDeviceOut(ticketId: string, onDone: () => void) {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  const [to, setTo] = useState('');
  /** Another of the business's stores repairs it, instead of someone outside. */
  const [ownStore, setOwnStore] = useState(false);
  const [store, setStore] = useState<string | null>(null);
  const shops = useOtherShops().filter((one) => one.closed !== true);
  const [phone, setPhone] = useState('');
  const [note, setNote] = useState('');
  const [photo, setPhoto] = useState<MediaRef | null>(null);
  const known = useRepairQuery(
    async (rt) => (await rt.query('outsideTechnicians', {})).rows,
    'outsideTechnicians',
  );
  const number = phone.trim();
  const badPhone = number !== '' && phoneInvalid(number);
  const shop = shops.find((one) => one.id === store);
  const asks = (ownStore ? shop === undefined : to.trim() === '')
    ? ownStore
      ? 'store'
      : 'name'
    : !ownStore && badPhone
      ? 'phone'
      : photo === null
        ? 'photo'
        : null;
  const missing = asks === null ? null : tn(SEND_OUT_ASKS[asks]);
  const submit = (): void => {
    if (missing !== null || photo === null) return;
    void runner
      .run(() =>
        runtime.run('sendDeviceOut', {
          ticketId,
          to: ownStore ? (shop?.name ?? '') : to.trim(),
          toStoreId: ownStore ? (shop?.id ?? null) : null,
          phone: ownStore || number === '' ? null : number,
          note: note.trim(),
          photo,
          // A technician keeps following what they sent out; the counter leaves it to be assigned.
          takes:
            runtime.hasPermission(REPAIR_PERMISSION.work) &&
            !runtime.hasPermission(REPAIR_PERMISSION.intake),
        }),
      )
      .then((result) => {
        if (result !== undefined) onDone();
      });
  };
  return {
    runner,
    /** Who repairs it: offered only where the business has another shop. */
    places:
      shops.length === 0
        ? []
        : (['technician', 'store'] as const).map((value) => ({
            value,
            label: tn(`repair.storeJob.place.${value}`),
          })),
    place: ownStore ? ('store' as const) : ('technician' as const),
    setPlace: (place: 'technician' | 'store') => setOwnStore(place === 'store'),
    shops,
    store,
    setStore,
    to,
    setTo,
    phone,
    setPhone: (text: string) => setPhone(phoneText(text)),
    phoneError: badPhone ? tn('repair.problem.customerPhone') : undefined,
    note,
    setNote,
    photo,
    setPhoto,
    /** Whoever the store sent phones to before, the latest first. */
    known: known.status === 'ready' ? known.data : [],
    /** One of those fills both fields; picked again, it empties them. */
    pick: (name: string | null) => {
      const who =
        known.status === 'ready' ? known.data.find((one) => one.name === name) : undefined;
      setTo(who?.name ?? '');
      setPhone(formatPhone(who?.phone ?? ''));
    },
    /** The part `missing` is about. */
    asks,
    missing,
    dirty:
      to.trim() !== '' || store !== null || number !== '' || note.trim() !== '' || photo !== null,
    submit,
  };
}

/** The phone is back from whoever repaired it elsewhere, with what they said of it and what they ask. */
export function useTakeDeviceBack(
  ticketId: string,
  storeJob: StoreJobOut | null,
  onDone: () => void,
) {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  const [note, setNote] = useState('');
  const cost = useOutsidePrice(null, true);
  const shop = useOtherShops().find((one) => one.id === storeJob?.toStoreId);
  // Another store's price is its own bill: there is nothing to ask.
  const missing = storeJob === null ? cost.missing : null;
  const submit = (): void => {
    if (missing !== null) return;
    void runner
      .run(() =>
        runtime.run('takeDeviceBack', {
          ticketId,
          note: note.trim(),
          price: storeJob === null ? cost.price : null,
        }),
      )
      .then((result) => {
        if (result !== undefined) onDone();
      });
  };
  return {
    runner,
    cost,
    missing,
    /** What another store charges, in words; null for anyone else, whose price is asked. */
    bill:
      storeJob === null
        ? null
        : storeJobBill(storeJob, shop?.name ?? tn('repair.storeJob.otherStore')),
    note,
    setNote,
    dirty: note.trim() !== '' || cost.choice !== null,
    submit,
  };
}

/** What HP hilang says of a DP the servisan holds: it goes back through Kas. Null when none. */
export function lostDownPaymentNote(downPayment: number | null): string | null {
  return downPayment === null || downPayment <= 0
    ? null
    : tn('repair.lost.downPayment', { amount: formatMoney(downPayment) });
}

/** What HP hilang warns of before the servisan is closed for good. */
export interface LostFacts {
  /** The DP the servisan holds, which goes back through Kas; null when none. */
  readonly downPayment: number | null;
  /** Who has the phone while it is out for repair (`lostOutsideNote`); null when it is here. */
  readonly outside: string | null;
}

/**
 * HP hilang (owners): close a servisan whose phone is gone, with why and, when settled, how the
 * customer was. Nothing is charged; a DP it holds goes back through Kas, as the step says.
 */
export function useMarkLost(
  ticketId: string,
  { downPayment, outside }: LostFacts,
  onDone: () => void,
) {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  const [reason, setReason] = useState('');
  const [settlement, setSettlement] = useState('');
  const complete = reason.trim() !== '';
  const owed = lostDownPaymentNote(downPayment);
  const submit = (): void => {
    if (!complete) return;
    const settled = settlement.trim();
    void runner
      .run(() =>
        runtime.run(
          'markDeviceLost',
          settled === '' ? { ticketId, reason } : { ticketId, reason, settlement: settled },
        ),
      )
      .then((result) => {
        if (result !== undefined) onDone();
      });
  };
  return {
    runner,
    reason,
    setReason,
    settlement,
    setSettlement,
    complete,
    dirty: reason.trim() !== '' || settlement.trim() !== '',
    /** Who has the phone, to be asked first; null when it is here. */
    outside,
    /** The DP going back, said by the customer's settlement; null when none. */
    owed,
    submit,
  };
}

/** What Buka lagi's confirm says: the cancellation bill it removes, if any, and where it returns. */
export function reopenExplain(
  ticket: Pick<TicketDetailRow, 'events' | 'workStarted' | 'cancelFee' | 'unrepairableReason'>,
): string {
  const status = statusLabel(reopenTarget(ticket));
  const fee = ticket.cancelFee ?? 0;
  return fee > 0
    ? tn(
        ticket.unrepairableReason === null
          ? 'repair.reopen.explainFee'
          : 'repair.reopen.explainCheckFee',
        { amount: formatMoney(fee), status },
      )
    : tn('repair.reopen.explain', { status });
}

/**
 * Buka lagi (owners): take a cancel back with why. The step names the bill it removes and the status
 * the servisan returns to.
 */
export function useReopenCancelled(
  ticket: Pick<
    TicketDetailRow,
    'id' | 'events' | 'workStarted' | 'cancelFee' | 'unrepairableReason'
  >,
  onDone: () => void,
  pageRunner?: ActionRunner,
) {
  const runtime = useRepairRuntime();
  const own = useActionRunner();
  const runner = pageRunner ?? own;
  const explain = reopenExplain(ticket);
  const [reason, setReason] = useState('');
  const complete = reason.trim() !== '';
  const submit = (): void => {
    if (!complete) return;
    void runner
      .run(() => runtime.run('reopenCancelled', { ticketId: ticket.id, reason }))
      .then((result) => {
        if (result !== undefined) onDone();
      });
  };
  return { runner, explain, reason, setReason, complete, submit };
}
