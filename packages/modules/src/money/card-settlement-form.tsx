// "Settlement EDC" at closing, the same on the phone and the PC: the counter settles a card machine,
// photographs its slip and types the total it prints. Each app only draws the form.
import { formatDayTimeInText, formatMoney, joinFactsWhole } from '@bolusi/i18n';
import type { MediaRef } from '@bolusi/schemas';
import { useState } from 'react';

import { useActionRunner, useDoneNote, type ActionRunner } from '../screen-kit/index.js';

import type { CardMachineRow, LastSettlement } from './card-settlements.js';
import { MONEY_PERMISSION } from './constants.js';
import { tm } from './i18n.js';
import { rupiah } from './payment-entry.js';
import { useMoneyQuery, useMoneyRuntime } from './runtime.js';

const NO_MACHINES: readonly CardMachineRow[] = [];

/** The store's card machines, for whoever counts the drawer; none while they are being read. */
export function useCardMachines(): readonly CardMachineRow[] {
  const may = useMoneyRuntime().hasPermission(MONEY_PERMISSION.countCash);
  const machines = useMoneyQuery(
    async (rt) => (may ? (await rt.query('cardMachines', {})).rows : NO_MACHINES),
    `cardMachines:${String(may)}`,
  );
  return machines.status === 'ready' ? machines.data : NO_MACHINES;
}

/** How many card payments wait for a settlement, over every machine. */
export function cardsWaiting(machines: readonly CardMachineRow[]): number {
  return machines.reduce((sum, machine) => sum + machine.waiting, 0);
}

/** What the way into "Settlement EDC" says: how many payments wait, or that none does. */
export function cardsWaitingLine(machines: readonly CardMachineRow[]): string {
  const count = cardsWaiting(machines);
  return count === 0 ? tm('money.card.noneWaiting') : tm('money.card.waiting', { count });
}

/** The PC's way in: how many payments wait, beside the name. */
export function cardsButtonLabel(machines: readonly CardMachineRow[]): string {
  const count = cardsWaiting(machines);
  return count === 0 ? tm('money.card.title') : `${tm('money.card.title')} (${String(count)})`;
}

export interface CardSettlementForm {
  readonly machines: readonly CardMachineRow[];
  readonly machine: CardMachineRow | null;
  /** Only while a new slip is entered: a slip put right stays on its machine. */
  readonly choosesMachine: boolean;
  readonly chooseMachine: (account: string) => void;
  readonly waiting: string | null;
  /** Nothing waits on the machine and no slip is being entered: said, with a way to record one. */
  readonly settled: boolean;
  readonly startAnyway: () => void;
  readonly digits: string;
  readonly setDigits: (digits: string) => void;
  readonly receipt: MediaRef | null;
  readonly takeSlip: () => void;
  /** What still keeps it from being saved. */
  readonly gap: string | null;
  /** The slip just saved says something else than Bolusi: read it again, or leave it so. */
  readonly differs: { readonly amount: number } | null;
  /** The machine's last settlement, while this person may still put it right. */
  readonly last: { readonly line: string; readonly agrees: boolean } | null;
  readonly fixLast: () => void;
  readonly fix: () => void;
  readonly submit: () => void;
  readonly finish: () => void;
  readonly runner: ActionRunner;
  readonly dirty: boolean;
}

export function useCardSettlement(onDone: () => void): CardSettlementForm {
  const runtime = useMoneyRuntime();
  const runner = useActionRunner();
  const { say } = useDoneNote();
  const machines = useCardMachines();
  const [picked, setPicked] = useState<string | null>(null);
  const [digits, setDigits] = useState('');
  const [receipt, setReceipt] = useState<MediaRef | null>(null);
  /** The settlement being put right; null for a new one. */
  const [fixing, setFixing] = useState<string | null>(null);
  /** A slip entered though Bolusi has no card payment waiting: one was forgotten. */
  const [started, setStarted] = useState(false);
  const [differs, setDiffers] = useState<{
    readonly entryId: string;
    readonly amount: number;
  } | null>(null);
  // The one with payments waiting leads, so a store with several goes down them in turn.
  const machine =
    machines.find((row) => row.account === picked) ??
    machines.find((row) => row.waiting > 0) ??
    machines[0] ??
    null;
  const amount = rupiah(digits);
  const gap =
    receipt === null
      ? tm('money.card.slipFirst')
      : amount === null
        ? tm('money.card.totalFirst')
        : null;
  /** Once a slip is being entered its machine stays, whatever syncs in meanwhile. */
  const keepMachine = (): void => setPicked(machine?.account ?? null);
  const clear = (): void => {
    setPicked(null);
    setDigits('');
    setReceipt(null);
    setFixing(null);
    setStarted(false);
    setDiffers(null);
  };
  /** Another machine still has payments waiting: on to its slip. Else this is done. */
  const next = (settled: string): void => {
    clear();
    if (!machines.some((row) => row.account !== settled && row.waiting > 0)) onDone();
  };
  const last: LastSettlement | null = fixing === null ? (machine?.last ?? null) : null;
  return {
    machines,
    machine,
    choosesMachine: machines.length > 1 && fixing === null,
    chooseMachine: setPicked,
    waiting:
      machine === null || fixing !== null
        ? null
        : machine.waiting === 0
          ? tm('money.card.noneWaiting')
          : tm('money.card.waiting', { count: machine.waiting }),
    settled:
      machine !== null &&
      machine.waiting === 0 &&
      fixing === null &&
      !started &&
      digits === '' &&
      receipt === null,
    startAnyway: () => {
      keepMachine();
      setStarted(true);
    },
    digits,
    setDigits: (typed) => {
      keepMachine();
      setDigits(typed);
    },
    receipt,
    takeSlip: () => {
      keepMachine();
      void runner
        .run(() => runtime.capturePhoto({ title: tm('money.card.slip') }))
        .then((captured) => {
          if (captured !== undefined && captured !== null) setReceipt(captured.mediaRef);
        });
    },
    gap,
    differs,
    last:
      last === null || !last.fixable
        ? null
        : {
            line: joinFactsWhole([
              tm('money.card.last', { time: formatDayTimeInText(last.settledAt) }),
              formatMoney(last.amount),
            ]),
            agrees: last.agrees,
          },
    fixLast: () => {
      if (last === null || machine === null) return;
      setPicked(machine.account);
      setFixing(last.entryId);
      setDigits(String(last.amount));
      setReceipt(last.receipt);
    },
    fix: () => {
      if (differs === null) return;
      setFixing(differs.entryId);
      setDiffers(null);
    },
    submit: () => {
      if (gap !== null || machine === null || amount === null || receipt === null) return;
      const { account } = machine;
      setPicked(account);
      void runner
        .run(async () => {
          let entryId = fixing;
          if (entryId === null) {
            entryId = (await runtime.run('settleCards', { account, amount, receipt })).entryId;
            // Saved: whatever fails next, saving again puts this one right instead of a second.
            setFixing(entryId);
          } else {
            await runtime.run('correctCardSettlement', { entryId, amount, receipt });
          }
          const { rows } = await runtime.query('cardMachines', {});
          const saved = rows.find((row) => row.account === account)?.last;
          return { entryId, agrees: saved?.entryId === entryId && saved.agrees };
        })
        .then((saved) => {
          if (saved === undefined) return;
          if (!saved.agrees) {
            setDiffers({ entryId: saved.entryId, amount });
            return;
          }
          say(tm('money.card.doneAgrees'));
          next(account);
        });
    },
    finish: () => {
      if (machine !== null) next(machine.account);
    },
    runner,
    // Saved already once it says it differs: leaving then loses nothing.
    dirty: differs === null && (digits !== '' || receipt !== null),
  };
}
