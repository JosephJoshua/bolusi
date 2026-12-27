// A store transfer's actions on the phone and the PC: sending parts, receiving what arrived,
// settling what never came (or came over), and cancelling a transfer. The screens only draw them.
import { formatDayTime, joinFactsWhole } from '@bolusi/i18n';
import type { MediaRef } from '@bolusi/schemas';
import { useState } from 'react';

import { useAskOnce } from '../../screen-kit/ask-once.js';
import { useActionRunner, type ActionRunner } from '../../screen-kit/index.js';

import { useInventoryRuntime } from '../runtime.js';
import type { BrokenPayer } from './damage.js';
import { decisionText } from './damage-view.js';
import { useStores } from './stores.js';
import {
  brokenOf,
  canDecide,
  countTotal,
  decideInput,
  overStockLines,
  placeWord,
  receiveInput,
  receiveProblem,
  receiveStart,
  sendInput,
  settleInput,
  settleMode,
  settleProblem,
  settleCountSet,
  settleStart,
  type BrokenPayers,
  type SendDraft,
  type SettleCounts,
  type SettleProblem,
} from './form.js';
import { ti, type InventoryKey } from '../i18n.js';
import type { TransferArrivalRow, TransferDamageRow, TransferDetailRow } from './queries.js';

/** Sends a draft; `onDone` gets the new transfer's id. The draft stays with its screen. */
export function useSendTransfer(onDone: (transferId: string) => void): {
  readonly runner: ActionRunner;
  /** What the first press asks about goods beyond the stock here; null before it. */
  readonly asks: (draft: SendDraft) => string | null;
  readonly send: (draft: SendDraft) => void;
} {
  const runtime = useInventoryRuntime();
  const runner = useActionRunner();
  const once = useAskOnce();
  const over = (draft: SendDraft): string | null => {
    const lines = overStockLines(draft);
    return lines.length === 0
      ? null
      : lines.map((line) => `${line.itemId}:${String(line.qty)}`).join(',');
  };
  return {
    runner,
    asks: (draft) => {
      const lines = overStockLines(draft);
      const [first] = lines;
      return first === undefined || !once.asked(over(draft))
        ? null
        : lines.length === 1
          ? ti('inventory.transfer.form.overAsk', {
              name: first.name,
              onHand: Math.max(0, first.onHand),
              count: first.qty,
            })
          : ti('inventory.transfer.form.overAskMany', { count: lines.length });
    },
    send: (draft) => {
      if (!once.passes(over(draft))) return;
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
  /**
   * "Ada yang rusak": how many of each part that came are broken, and the photo that shows it. Null
   * where broken pieces cannot be reported: no camera, or broken parts sent back to a Gudang.
   */
  readonly broken: {
    readonly shown: boolean;
    readonly show: () => void;
    readonly hide: () => void;
    readonly of: (itemId: string) => number;
    readonly set: (itemId: string, qty: number) => void;
    readonly total: number;
    readonly photo: MediaRef | null;
    readonly takePhoto: () => void;
  } | null;
  readonly note: string;
  readonly setNote: (note: string) => void;
  /**
   * The step's one button: into stock, only a report when everything that came is broken, or the
   * camera while the broken pieces have no photo yet.
   */
  readonly primary: { readonly label: string; readonly run: () => void; readonly ready: boolean };
  /** "6 masuk ke stok, 1 dilaporkan rusak": what saving does, once some is broken; else null. */
  readonly split: string | null;
  readonly dirty: boolean;
}

/** What arrived: each line starts at what is still awaited. */
export function useReceiveTransfer(
  transfer: TransferDetailRow,
  /** Gets what the save did, to say. */
  onDone: (said: InventoryKey) => void,
): ReceiveTransferForm {
  const runtime = useInventoryRuntime();
  const runner = useActionRunner();
  const [start] = useState(() => receiveStart(transfer));
  const [counts, setCounts] = useState(start);
  const [note, setNote] = useState('');
  const [brokenShown, setBrokenShown] = useState(false);
  const [brokenCounts, setBrokenCounts] = useState<Readonly<Record<string, number>>>({});
  const [photo, setPhoto] = useState<MediaRef | null>(null);
  const draft = { counts: brokenShown ? brokenCounts : {}, photo: brokenShown ? photo : null };
  const total = countTotal(counts);
  const brokenTotal = Object.keys(counts).reduce(
    (sum, itemId) => sum + brokenOf(counts, draft, itemId),
    0,
  );
  const camera = runtime.capturePhoto;
  const allBroken = brokenTotal > 0 && brokenTotal === total;
  const problem = receiveProblem(counts, draft);
  const takePhoto = (): void => {
    if (camera === undefined) return;
    void runner
      .run(() => camera({ title: ti('inventory.transfer.broken.photo') }))
      .then((captured) => {
        if (captured !== undefined && captured !== null) setPhoto(captured.mediaRef);
      });
  };
  const save = (): void => {
    void runner
      .run(() => runtime.run('receiveTransfer', receiveInput(transfer, counts, note, draft)))
      .then((result) => {
        if (result === undefined) return;
        onDone(
          allBroken
            ? 'inventory.transfer.broken.done.reported'
            : brokenTotal > 0
              ? 'inventory.transfer.broken.done.receivedSome'
              : transfer.place === 'rusak'
                ? 'inventory.transfer.rusak.done'
                : 'inventory.transfer.done.received',
        );
      });
  };
  return {
    runner,
    broken:
      camera === undefined || transfer.place === 'rusak'
        ? null
        : {
            shown: brokenShown,
            show: () => setBrokenShown(true),
            hide: () => setBrokenShown(false),
            of: (itemId) => brokenOf(counts, draft, itemId),
            set: (itemId, qty) => setBrokenCounts((now) => ({ ...now, [itemId]: qty })),
            total: brokenTotal,
            photo,
            takePhoto,
          },
    primary:
      problem === 'needPhoto'
        ? { label: ti('inventory.transfer.broken.takePhoto'), run: takePhoto, ready: true }
        : {
            label: allBroken
              ? ti('inventory.transfer.broken.report')
              : ti('inventory.transfer.receive.save', { place: placeWord(transfer.place) }),
            run: save,
            ready: problem === null,
          },
    split:
      brokenTotal === 0 || allBroken
        ? null
        : ti('inventory.transfer.broken.split', {
            whole: total - brokenTotal,
            broken: brokenTotal,
          }),
    counts,
    setCount: (itemId, qty) => setCounts((now) => ({ ...now, [itemId]: qty })),
    note,
    setNote,
    dirty:
      JSON.stringify(counts) !== JSON.stringify(start) ||
      note !== '' ||
      brokenTotal > 0 ||
      draft.photo !== null,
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

export interface DecideBrokenForm {
  readonly runner: ActionRunner;
  readonly payers: BrokenPayers;
  readonly pick: (itemId: string, payer: BrokenPayer) => void;
  readonly note: string;
  readonly setNote: (note: string) => void;
  /** Every part has its payer. */
  readonly ready: boolean;
  readonly dirty: boolean;
  /** Set once saving was asked: what the decision comes to, said before it stands for good. */
  readonly confirming: string | null;
  readonly ask: () => void;
  readonly back: () => void;
  readonly save: () => void;
}

/** The sending owner says, part by part, who pays for the pieces that came in broken. */
export function useDecideBroken(
  transfer: TransferDetailRow,
  /** Gets who pays, to say. */
  onDone: (said: InventoryKey) => void,
): DecideBrokenForm {
  const runtime = useInventoryRuntime();
  const stores = useStores();
  const [asked, setAsked] = useState(false);
  const runner = useActionRunner();
  const [payers, setPayers] = useState<BrokenPayers>({});
  const [note, setNote] = useState('');
  return {
    runner,
    payers,
    pick: (itemId, payer) => setPayers((now) => ({ ...now, [itemId]: payer })),
    note,
    setNote,
    ready: canDecide(transfer, payers),
    dirty: Object.keys(payers).length > 0 || note !== '',
    confirming: asked ? decisionText(transfer, payers, stores) : null,
    ask: () => setAsked(true),
    back: () => setAsked(false),
    save: () => {
      setAsked(false);
      const picked = new Set(Object.values(payers));
      void runner
        .run(() => runtime.run('decideBroken', decideInput(transfer, payers, note)))
        .then((result) => {
          if (result === undefined) return;
          onDone(
            picked.size > 1
              ? 'inventory.transfer.broken.done.decided'
              : picked.has('sender')
                ? 'inventory.transfer.broken.done.decidedHere'
                : 'inventory.transfer.broken.done.decidedThere',
          );
        });
    },
  };
}

/** Takes back a report of broken pieces the owner has not decided on: they are awaited again. */
export function useWithdrawDamage(onDone: () => void): {
  readonly runner: ActionRunner;
  readonly withdraw: (row: TransferDetailRow, damage: TransferDamageRow) => void;
} {
  const runtime = useInventoryRuntime();
  const runner = useActionRunner();
  return {
    runner,
    withdraw: (row, damage) => {
      void runner
        .run(() =>
          runtime.run('withdrawTransferDamage', {
            transferId: row.id,
            fromStoreId: row.fromStoreId,
            damageId: damage.id,
          }),
        )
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
      place: placeWord(transfer.place),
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
