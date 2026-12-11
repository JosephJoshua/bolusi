// The technician's and the counter's small ticket steps, the same on the phone and the PC: before
// photos to start work, after photos (and a note) to mark it repaired, waiting for parts, and an
// owner taking back a handover recorded by mistake. Each app only draws the form.
import { formatMoney } from '@bolusi/i18n';
import type { MediaRef } from '@bolusi/schemas';
import { useState } from 'react';

import { INVENTORY_PERMISSION } from '../inventory/constants.js';
import { useActionRunner, type ActionRunner } from '../screen-kit/index.js';

import type { WorkPhotoStage } from './constants.js';
import { reopenTarget } from './flows.js';
import { tn, type RepairKey } from './i18n.js';
import { statusLabel } from './labels.js';
import type { TicketDetailRow } from './queries.js';
import { useRepairRuntime } from './runtime.js';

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

/** At least one photo is required either way (owner decision, 2026-10-25). */
export function useWorkPhotos(ticketId: string, stage: WorkPhotoStage, onDone: () => void) {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  const [photos, setPhotos] = useState<readonly MediaRef[]>([]);
  const [note, setNote] = useState('');
  const submit = (): void => {
    void runner
      .run(() =>
        stage === 'before'
          ? runtime.run('startWork', { ticketId, beforePhotos: [...photos] })
          : runtime.run('markRepaired', { ticketId, afterPhotos: [...photos], note }),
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
    copy: WORK_STAGE_COPY[stage],
    dirty: photos.length > 0 || note.trim() !== '',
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
export function useUndoHandover(ticketId: string, onDone: () => void) {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  const [reason, setReason] = useState('');
  const complete = reason.trim() !== '';
  const submit = (): void => {
    if (!complete) return;
    void runner
      .run(() => runtime.run('undoHandover', { ticketId, reason }))
      .then((result) => {
        if (result !== undefined) onDone();
      });
  };
  return { runner, reason, setReason, complete, submit };
}

/**
 * Lepas HP (owners): let go of a finished phone nobody collected, with why and a photo of it as it
 * leaves the shelf.
 */
export function useReleaseDevice(ticketId: string, onDone: () => void) {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  const [reason, setReason] = useState('');
  const [photo, setPhoto] = useState<MediaRef | null>(null);
  const complete = reason.trim() !== '' && photo !== null;
  const submit = (): void => {
    if (!complete) return;
    void runner
      .run(() => runtime.run('releaseDevice', { ticketId, reason, photo }))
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
    complete,
    dirty: reason.trim() !== '' || photo !== null,
    submit,
  };
}

/** What HP hilang says of a DP the servisan holds: it goes back through Kas. Null when none. */
export function lostDownPaymentNote(downPayment: number | null): string | null {
  return downPayment === null || downPayment <= 0
    ? null
    : tn('repair.lost.downPayment', { amount: formatMoney(downPayment) });
}

/**
 * HP hilang (owners): close a servisan whose phone is gone, with why and, when settled, how the
 * customer was. Nothing is charged; a DP it holds goes back through Kas, as the step says.
 */
export function useMarkLost(ticketId: string, downPayment: number | null, onDone: () => void) {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  const [reason, setReason] = useState('');
  const [settlement, setSettlement] = useState('');
  const complete = reason.trim() !== '';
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
    downPaymentNote: lostDownPaymentNote(downPayment),
    submit,
  };
}

/** What Buka lagi's confirm says: the cancellation bill it removes, if any, and where it returns. */
export function reopenExplain(
  ticket: Pick<TicketDetailRow, 'events' | 'workStarted' | 'cancelFee'>,
): string {
  const status = statusLabel(reopenTarget(ticket));
  const fee = ticket.cancelFee ?? 0;
  return fee > 0
    ? tn('repair.reopen.explainFee', { amount: formatMoney(fee), status })
    : tn('repair.reopen.explain', { status });
}

/**
 * Buka lagi (owners): take a cancel back with why. The step names the bill it removes and the status
 * the servisan returns to.
 */
export function useReopenCancelled(
  ticket: Pick<TicketDetailRow, 'id' | 'events' | 'workStarted' | 'cancelFee'>,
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
