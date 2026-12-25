// A store transfer's actions on the phone and the PC: sending parts, receiving what arrived,
// settling what never came (or came over), and cancelling a transfer. The screens only draw them.
import { formatDayTime, joinFactsWhole } from '@bolusi/i18n';
import { useState } from 'react';

import { useActionRunner, type ActionRunner } from '../../screen-kit/index.js';

import { useInventoryRuntime } from '../runtime.js';
import {
  countTotal,
  receiveInput,
  receiveStart,
  sendInput,
  settleInput,
  settleMode,
  settleProblem,
  settleCountSet,
  settleStart,
  type SendDraft,
  type SettleCounts,
  type SettleProblem,
} from './form.js';
import { ti } from '../i18n.js';
import type { TransferArrivalRow, TransferDetailRow } from './queries.js';

/** Sends a draft; `onDone` gets the new transfer's id. The draft stays with its screen. */
export function useSendTransfer(onDone: (transferId: string) => void): {
  readonly runner: ActionRunner;
  readonly send: (draft: SendDraft) => void;
} {
  const runtime = useInventoryRuntime();
  const runner = useActionRunner();
  return {
    runner,
    send: (draft) => {
      void runner
        .run(
          async () =>
            (
              await runtime.run(
                'sendTransfer',
                sendInput(draft),
                draft.aiTurnId === undefined ? undefined : { aiTurnId: draft.aiTurnId },
              )
            ).transferId,
        )
        .then((transferId) => {
          if (transferId !== undefined) onDone(transferId);
        });
    },
  };
}

export interface ReceiveTransferForm {
  readonly runner: ActionRunner;
  readonly counts: Readonly<Record<string, number>>;
  readonly setCount: (itemId: string, qty: number) => void;
  readonly note: string;
  readonly setNote: (note: string) => void;
  /** How many parts in all are being received. */
  readonly total: number;
  readonly dirty: boolean;
  readonly save: () => void;
}

/** What arrived: each line starts at what is still awaited. */
export function useReceiveTransfer(
  transfer: TransferDetailRow,
  onDone: () => void,
): ReceiveTransferForm {
  const runtime = useInventoryRuntime();
  const runner = useActionRunner();
  const [start] = useState(() => receiveStart(transfer));
  const [counts, setCounts] = useState(start);
  const [note, setNote] = useState('');
  return {
    runner,
    counts,
    setCount: (itemId, qty) => setCounts((now) => ({ ...now, [itemId]: qty })),
    note,
    setNote,
    total: countTotal(counts),
    dirty: JSON.stringify(counts) !== JSON.stringify(start) || note !== '',
    save: () => {
      void runner
        .run(() => runtime.run('receiveTransfer', receiveInput(transfer, counts, note)))
        .then((result) => {
          if (result !== undefined) onDone();
        });
    },
  };
}

export interface SettleTransferForm {
  readonly runner: ActionRunner;
  readonly counts: SettleCounts;
  readonly set: (outcome: keyof SettleCounts, itemId: string, qty: number) => void;
  readonly reason: string;
  readonly setReason: (reason: string) => void;
  /** More arrived than was sent, rather than less. */
  readonly over: boolean;
  /** Why it cannot be saved yet, or null. */
  readonly problem: SettleProblem | null;
  /** Some parts are written off as lost. */
  readonly writesOff: boolean;
  readonly dirty: boolean;
  readonly save: () => void;
}

export function useSettleTransfer(
  transfer: TransferDetailRow,
  onDone: () => void,
): SettleTransferForm {
  const runtime = useInventoryRuntime();
  const runner = useActionRunner();
  const [start] = useState(() => settleStart(transfer));
  const [counts, setCounts] = useState<SettleCounts>(start);
  const [reason, setReason] = useState('');
  return {
    runner,
    counts,
    set: (outcome, itemId, qty) =>
      setCounts((now) => settleCountSet(transfer, now, outcome, itemId, qty)),
    reason,
    setReason,
    over: settleMode(transfer) === 'over',
    problem: settleProblem(transfer, counts, reason),
    writesOff: Object.values(counts.lost).some((qty) => qty > 0),
    dirty: JSON.stringify(counts) !== JSON.stringify(start) || reason !== '',
    save: () => {
      void runner
        .run(() => runtime.run('settleTransfer', settleInput(transfer, counts, reason)))
        .then((result) => {
          if (result !== undefined) onDone();
        });
    },
  };
}

/** Cancels a transfer that has not arrived anywhere yet. */
export function useCancelTransfer(onDone: () => void): {
  readonly runner: ActionRunner;
  readonly cancel: (row: TransferDetailRow) => void;
} {
  const runtime = useInventoryRuntime();
  const runner = useActionRunner();
  return {
    runner,
    cancel: (row) => {
      void runner
        .run(() => runtime.run('cancelTransfer', { transferId: row.id, reason: null }))
        .then((result) => {
          if (result !== undefined) onDone();
        });
    },
  };
}

/** Voids an arrival recorded by mistake, with why: its parts leave stock, the transfer waits again. */
export function useVoidArrival(
  transfer: TransferDetailRow,
  arrival: TransferArrivalRow,
  onDone: () => void,
): {
  readonly runner: ActionRunner;
  readonly reason: string;
  readonly setReason: (reason: string) => void;
  /** Which arrival: the transfer's number and when it came ("TR-M2X-0018 · 08/12/2026 13.00"). */
  readonly reference: string;
  /** What the arrival brought, as the confirm names it ("LCD Redmi Note 10 × 2"). */
  readonly summary: string;
  /** What voiding it does, in one sentence. */
  readonly consequence: string;
  /** A save waits for the reason. */
  readonly ready: boolean;
  readonly save: () => void;
} {
  const runtime = useInventoryRuntime();
  const runner = useActionRunner();
  const [reason, setReason] = useState('');
  return {
    runner,
    reason,
    setReason,
    reference: joinFactsWhole([transfer.transferNumber, formatDayTime(arrival.at)]),
    summary: arrival.lines
      .map((line) => ti('inventory.transfer.detail.line', { name: line.name, qty: line.qty }))
      .join(', '),
    consequence: ti('inventory.transfer.voidArrival.hint', {
      count: arrival.lines.reduce((sum, line) => sum + line.qty, 0),
    }),
    ready: reason.trim() !== '',
    save: () => {
      void runner
        .run(() =>
          runtime.run('voidTransferArrival', {
            transferId: transfer.id,
            arrivalId: arrival.id,
            reason,
          }),
        )
        .then((result) => {
          if (result !== undefined) onDone();
        });
    },
  };
}
