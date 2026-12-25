// One item's actions on the phone and the PC: counting what is on the shelf (Koreksi stok), moving
// damaged parts to Rusak and back, archiving or restoring the item, and its Modal awal. The screens only draw them.
import { formatMoney } from '@bolusi/i18n';
import { useState } from 'react';

import { useActionRunner, type ActionRunner } from '../screen-kit/index.js';

import { acceptsRupiahText, groupedRupiah, parseRupiah, rupiahDigits } from '../shared/rupiah.js';

import { countFarAbove, countNeedsReason, MAX_UNIT_COST, type RusakCause } from './constants.js';
import { ti } from './i18n.js';
import { itemDetails, type ItemDetailRow, type ItemRow } from './queries.js';
import { useInventoryRuntime } from './runtime.js';
import { notCountText } from './typed-count.js';

export interface CountStockForm {
  readonly runner: ActionRunner;
  /** What the store has on record now. */
  readonly recorded: number;
  /** Null while the box holds no usable number: empty, or a code scanned into it. */
  readonly counted: number | null;
  readonly setCounted: (counted: number) => void;
  /** The box holds this instead of a number. */
  readonly setInvalid: (typed: string) => void;
  /** Why what the box holds cannot be saved; null for a number. */
  readonly invalid: string | null;
  readonly note: string;
  readonly setNote: (note: string) => void;
  /** The record and the difference in words, said under the count as it changes. */
  readonly caption: string;
  readonly dirty: boolean;
  /** The count lowers stock, so the note is a required reason. */
  readonly needsReason: boolean;
  /** A save was tried without the reason it needs. */
  readonly reasonMissing: boolean;
  /** A save was tried with a number far above the record: saving again keeps it. */
  readonly farAbove: boolean;
  readonly save: () => void;
}

/**
 * The count starts at the record (never below zero), so a matching count is one tap. `onDone`
 * gets `matched`: the shelf held what was recorded, so only the check went on record.
 */
export function useCountStock(part: ItemRow, onDone: (matched: boolean) => void): CountStockForm {
  const runtime = useInventoryRuntime();
  const runner = useActionRunner();
  const recorded = part.onHand;
  const start = Math.max(0, recorded);
  const [counted, setCounted] = useState<number | null>(start);
  const [typedWrong, setTypedWrong] = useState('');
  const [farAbove, setFarAbove] = useState(false);
  const [note, setNote] = useState('');
  const [noReason, setNoReason] = useState(false);
  const needsReason = counted !== null && countNeedsReason(counted, recorded);

  const save = (): void => {
    if (counted === null) return;
    if (needsReason && note.trim() === '') {
      setNoReason(true);
      return;
    }
    if (!farAbove && countFarAbove(counted, recorded)) {
      setFarAbove(true);
      return;
    }
    void runner
      .run(() =>
        runtime.run('countStock', {
          counts: [{ itemId: part.id, counted }],
          note: note.trim() === '' ? null : note,
        }),
      )
      .then((result) => {
        if (result !== undefined) onDone(counted === recorded);
      });
  };

  const difference = (counted ?? recorded) - recorded;
  return {
    runner,
    recorded,
    counted,
    setCounted: (next) => {
      setCounted(next);
      setFarAbove(false);
    },
    setInvalid: (typed) => {
      setCounted(null);
      setTypedWrong(typed);
      setFarAbove(false);
    },
    note,
    setNote: (next) => {
      setNote(next);
      setNoReason(false);
    },
    caption: [
      ti('inventory.count.recorded', { count: recorded }),
      ...(counted === null
        ? []
        : [
            difference === 0
              ? ti('inventory.count.same')
              : difference > 0
                ? ti('inventory.count.more', { count: difference })
                : ti('inventory.count.less', { count: -difference }),
          ]),
    ].join(' · '),
    invalid: counted === null ? notCountText(typedWrong) : null,
    dirty: counted !== start || note !== '',
    needsReason,
    reasonMissing: needsReason && noReason,
    farAbove,
    save,
  };
}

/** Which way parts move: set aside into Rusak, or (owners) back from Rusak into stock. */
export type RusakMove = 'toRusak' | 'fromRusak';

export interface MoveRusakForm {
  readonly runner: ActionRunner;
  readonly qty: number;
  readonly setQty: (qty: number) => void;
  /** The most that can move: what is on the shelf, or what is in Rusak. */
  readonly max: number;
  readonly note: string;
  readonly setNote: (note: string) => void;
  /** Stock and Rusak once the move is saved, said under the number as it changes. */
  readonly caption: string;
  readonly dirty: boolean;
  /** Into Rusak only: whose fault the damage is; null until picked, and null for a move back. */
  readonly cause: RusakCause | null;
  readonly setCause: (cause: RusakCause) => void;
  /** What still stops the save, said in one line beside its button; null when it can go. */
  readonly problem: string | null;
  readonly save: () => void;
}

/** Moving parts to Rusak or back starts at one piece; every move says why. */
export function useMoveRusak(part: ItemRow, move: RusakMove, onDone: () => void): MoveRusakForm {
  const runtime = useInventoryRuntime();
  const runner = useActionRunner();
  const [qty, setQty] = useState(1);
  const [note, setNote] = useState('');
  const [cause, setCause] = useState<RusakCause | null>(null);
  const max = Math.max(1, move === 'toRusak' ? part.onHand : part.rusak);
  const sign = move === 'toRusak' ? 1 : -1;
  // The cause first: it is the first thing asked.
  const problem =
    move === 'toRusak' && cause === null
      ? ti('inventory.rusak.causeHint')
      : note.trim() === ''
        ? ti('inventory.rusak.reasonMissing')
        : null;

  const save = (): void => {
    if (problem !== null) return;
    void runner
      .run(() =>
        move === 'toRusak' && cause !== null
          ? runtime.run('moveToRusak', { itemId: part.id, qty, note, cause })
          : runtime.run('moveFromRusak', { itemId: part.id, qty, note }),
      )
      .then((result) => {
        if (result !== undefined) onDone();
      });
  };

  return {
    runner,
    qty,
    setQty,
    max,
    note,
    setNote,
    caption: ti('inventory.rusak.after', {
      stock: part.onHand - sign * qty,
      rusak: part.rusak + sign * qty,
    }),
    dirty: qty !== 1 || note !== '' || cause !== null,
    cause,
    setCause,
    problem,
    save,
  };
}

/** Archives or restores an item, keeping its details; `onDone` says which landed. */
export function useArchiveItem(onDone: (archived: boolean) => void): {
  readonly runner: ActionRunner;
  readonly setArchived: (row: ItemDetailRow, archived: boolean) => void;
} {
  const runtime = useInventoryRuntime();
  const runner = useActionRunner();
  return {
    runner,
    setArchived: (row, archived) => {
      void runner
        .run(() => runtime.run('editItem', { itemId: row.id, archived, ...itemDetails(row) }))
        .then((result) => {
          if (result !== undefined) onDone(archived);
        });
    },
  };
}

/** Under Modal awal's field: what the amount does, or the one it replaces. */
export const openingNote = (saved: number | null): string =>
  saved === null
    ? ti('inventory.opening.note')
    : ti('inventory.opening.was', { amount: formatMoney(saved) });

export interface OpeningCostForm {
  readonly runner: ActionRunner;
  /** The typed amount, grouped as rupiah. */
  readonly text: string;
  readonly setText: (text: string) => void;
  /** The amount, or null while nothing usable is typed. */
  readonly unitCost: number | null;
  /** Differs from what is saved. */
  readonly dirty: boolean;
  /** A save was tried with no amount. */
  readonly missing: boolean;
  readonly save: () => void;
}

/**
 * Modal awal: what the part's counted stock cost a piece, typed by an owner. `saved` is the one
 * typed before, to correct; null for the first.
 */
export function useOpeningCost(
  itemId: string,
  saved: number | null,
  onDone: () => void,
): OpeningCostForm {
  const runtime = useInventoryRuntime();
  const runner = useActionRunner();
  const [digits, setDigits] = useState(saved === null ? '' : String(saved));
  const [missing, setMissing] = useState(false);
  const unitCost = parseRupiah(digits, MAX_UNIT_COST);
  return {
    runner,
    text: groupedRupiah(digits),
    setText: (next) => {
      if (!acceptsRupiahText(next, MAX_UNIT_COST)) return;
      setDigits(rupiahDigits(next));
      setMissing(false);
    },
    unitCost,
    dirty: unitCost !== saved,
    missing,
    save: () => {
      if (unitCost === null) {
        setMissing(true);
        return;
      }
      if (unitCost === saved) {
        onDone();
        return;
      }
      void runner
        .run(() => runtime.run('setOpeningCost', { itemId, unitCost }))
        .then((result) => {
          if (result !== undefined) onDone();
        });
    },
  };
}
