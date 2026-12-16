// One item's actions on the phone and the PC: counting what is on the shelf (Koreksi stok), moving
// damaged parts to Rusak and back, archiving or restoring the item, and its Modal awal. The screens only draw them.
import { useState } from 'react';

import { useActionRunner, type ActionRunner } from '../screen-kit/index.js';

import { acceptsRupiahText, groupedRupiah, parseRupiah } from '../shared/rupiah.js';

import { countNeedsReason, MAX_UNIT_COST, type RusakCause } from './constants.js';
import { ti } from './i18n.js';
import { itemDetails, type ItemDetailRow, type ItemRow } from './queries.js';
import { useInventoryRuntime } from './runtime.js';

export interface CountStockForm {
  readonly runner: ActionRunner;
  /** What the store has on record now. */
  readonly recorded: number;
  readonly counted: number;
  readonly setCounted: (counted: number) => void;
  readonly note: string;
  readonly setNote: (note: string) => void;
  /** The count less the record: what saving changes. */
  readonly difference: number;
  /** The record and the difference in words, said under the count as it changes. */
  readonly caption: string;
  readonly dirty: boolean;
  /** The count lowers stock, so the note is a required reason. */
  readonly needsReason: boolean;
  /** A save was tried without the reason it needs. */
  readonly reasonMissing: boolean;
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
  const [counted, setCounted] = useState(start);
  const [note, setNote] = useState('');
  const [noReason, setNoReason] = useState(false);
  const needsReason = countNeedsReason(counted, recorded);

  const save = (): void => {
    if (needsReason && note.trim() === '') {
      setNoReason(true);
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

  const difference = counted - recorded;
  return {
    runner,
    recorded,
    counted,
    setCounted,
    note,
    setNote: (next) => {
      setNote(next);
      setNoReason(false);
    },
    difference,
    caption: `${ti('inventory.count.recorded', { count: recorded })} · ${
      difference === 0
        ? ti('inventory.count.same')
        : difference > 0
          ? ti('inventory.count.more', { count: difference })
          : ti('inventory.count.less', { count: -difference })
    }`,
    dirty: counted !== start || note !== '',
    needsReason,
    reasonMissing: needsReason && noReason,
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
  /** A save was tried without the reason every move needs. */
  readonly noteMissing: boolean;
  /** Into Rusak only: whose fault the damage is; null until picked, and null for a move back. */
  readonly cause: RusakCause | null;
  readonly setCause: (cause: RusakCause) => void;
  /** A save into Rusak was tried with no cause picked. */
  readonly causeMissing: boolean;
  readonly save: () => void;
}

/** Moving parts to Rusak or back starts at one piece; every move says why. */
export function useMoveRusak(part: ItemRow, move: RusakMove, onDone: () => void): MoveRusakForm {
  const runtime = useInventoryRuntime();
  const runner = useActionRunner();
  const [qty, setQty] = useState(1);
  const [note, setNote] = useState('');
  const [noNote, setNoNote] = useState(false);
  const [cause, setCause] = useState<RusakCause | null>(null);
  const [noCause, setNoCause] = useState(false);
  const max = Math.max(1, move === 'toRusak' ? part.onHand : part.rusak);
  const sign = move === 'toRusak' ? 1 : -1;

  const save = (): void => {
    const causeMissing = move === 'toRusak' && cause === null;
    if (note.trim() === '' || causeMissing) {
      setNoNote(note.trim() === '');
      setNoCause(causeMissing);
      return;
    }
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
    setNote: (next) => {
      setNote(next);
      setNoNote(false);
    },
    caption: ti('inventory.rusak.after', {
      stock: part.onHand - sign * qty,
      rusak: part.rusak + sign * qty,
    }),
    dirty: qty !== 1 || note !== '' || cause !== null,
    noteMissing: noNote,
    cause,
    setCause: (next) => {
      setCause(next);
      setNoCause(false);
    },
    causeMissing: noCause,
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

export interface OpeningCostForm {
  readonly runner: ActionRunner;
  /** The typed amount, grouped as rupiah. */
  readonly text: string;
  readonly setText: (text: string) => void;
  /** The amount, or null while nothing usable is typed. */
  readonly unitCost: number | null;
  /** A save was tried with no amount. */
  readonly missing: boolean;
  readonly save: () => void;
}

/** Modal awal: what the part's counted stock cost a piece, for an owner to type once. */
export function useOpeningCost(itemId: string, onDone: () => void): OpeningCostForm {
  const runtime = useInventoryRuntime();
  const runner = useActionRunner();
  const [digits, setDigits] = useState('');
  const [missing, setMissing] = useState(false);
  const unitCost = parseRupiah(digits, MAX_UNIT_COST);
  return {
    runner,
    text: groupedRupiah(digits),
    setText: (next) => {
      if (!acceptsRupiahText(next, MAX_UNIT_COST)) return;
      setDigits(next.replace(/\D/g, ''));
      setMissing(false);
    },
    unitCost,
    missing,
    save: () => {
      if (unitCost === null) {
        setMissing(true);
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
