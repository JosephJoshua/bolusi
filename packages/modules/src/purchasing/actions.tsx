// Purchasing's commands on the phone and the PC: saving and placing an order, cancelling it,
// receiving what came, pricing a delivered part, saving or voiding a supplier bill, saving a
// supplier, and sending and settling a return. Paying a supplier lives in `pay.tsx`. The screens only lay the forms out.
import { formatMoney, joinFactsWhole, keepCodeWhole } from '@bolusi/i18n';
import { useRef, useState } from 'react';

import { refusedAtField, useActionRunner, type ActionRunner } from '../screen-kit/index.js';

import { INVENTORY_PERMISSION } from '../inventory/constants.js';
import { useOddCostCheck, type OddCostCheck } from '../inventory/odd-cost-check.js';
import { useInventoryRuntime } from '../inventory/runtime.js';
import { billGap, billInput, dueOnOf, draftUnitCost, type BillDraft } from './bills/bill-form.js';
import { linePieces } from './bills/landed.js';
import type { BillDetailRow, BillRow } from './bills/queries.js';
import { MAX_WARRANTY_DAYS } from './claims/claimable.js';
import { PURCHASING_PERMISSION, buysParts, opensBills, type ReturnAnswer } from './constants.js';
import { tp, type PurchasingKey } from './i18n.js';
import {
  draftOf,
  orderInput,
  receiptCount,
  receiptItemsLine,
  receiptWhen,
  fromNota,
  receiveInput,
  type OrderDraft,
} from './order-form.js';
import {
  orderGoods,
  type OrderDetailRow,
  type OrderLineRow,
  type ReceiptCostRow,
  type ReceiptRow,
  type SupplierRow,
} from './queries.js';
import {
  OUTCOME_LABEL,
  cancelReturnText,
  returnInput,
  returnProblem,
  settleReturnInput,
  settleReturnProblem,
  settleReturnStart,
  type ReturnDraft,
  type SettleReturnDraft,
  type SettleReturnProblem,
  returnOutcomes,
} from './returns/return-form.js';
import type { ReturnCreditRow, ReturnDetailRow, ReturnSettlementRow } from './returns/queries.js';
import { usePurchasingQuery, usePurchasingRuntime } from './runtime.js';

/** Saves a new or changed order, placing it at once when `place`. */
export function useSaveOrder(
  orderId: string | undefined,
  onDone: (orderId: string, placed: boolean) => void,
): { readonly runner: ActionRunner; readonly save: (draft: OrderDraft, place: boolean) => void } {
  const runtime = usePurchasingRuntime();
  const runner = useActionRunner();
  return {
    runner,
    save: (draft, place) => {
      void runner
        .run(async () =>
          orderId === undefined
            ? (
                await runtime.run(
                  'draftOrder',
                  // A nota's pages, and the lines matched by hand, go with the order only as it is placed.
                  {
                    ...orderInput(draft, place),
                    orderId: draft.orderId,
                    notaPhotos: place ? [...(draft.notaPhotos ?? [])] : [],
                    notaWords: place && fromNota(draft) ? [...(draft.notaWords ?? [])] : [],
                  },
                  // An order Tanya AI drafted is saved with the AI mark.
                  draft.aiTurnId === undefined || draft.aiTurnId === null
                    ? undefined
                    : { aiTurnId: draft.aiTurnId },
                )
              ).orderId
            : (await runtime.run('editOrder', { orderId, ...orderInput(draft, place) })).orderId,
        )
        .then((saved) => {
          if (saved !== undefined) onDone(saved, place);
        });
    },
  };
}

/** An order's own actions: placing a draft as it stands, and cancelling. */
export function useOrderActions(done: {
  readonly onPlaced: () => void;
  readonly onCancelled: () => void;
}): {
  readonly runner: ActionRunner;
  readonly place: (row: OrderDetailRow) => void;
  readonly cancel: (row: OrderDetailRow) => void;
} {
  const runtime = usePurchasingRuntime();
  const runner = useActionRunner();
  return {
    runner,
    place: (row) => {
      void runner
        .run(() => runtime.run('editOrder', { orderId: row.id, ...orderInput(draftOf(row), true) }))
        .then((result) => {
          if (result !== undefined) done.onPlaced();
        });
    },
    cancel: (row) => {
      void runner
        .run(() => runtime.run('cancelOrder', { orderId: row.id, reason: null }))
        .then((result) => {
          if (result !== undefined) done.onCancelled();
        });
    },
  };
}

/** Records what came of an order; `prices` are typed digits per part, '' for none. */
export function useReceiveOrder(
  order: OrderDetailRow,
  onDone: () => void,
): {
  readonly runner: ActionRunner;
  readonly save: (
    goods: readonly Pick<OrderLineRow, 'itemId'>[],
    counts: Readonly<Record<string, number>>,
    note: string,
    prices: Readonly<Record<string, string>>,
    notaWords?: readonly { readonly itemId: string; readonly text: string }[],
  ) => void;
} {
  const runtime = usePurchasingRuntime();
  const runner = useActionRunner();
  return {
    runner,
    save: (goods, counts, note, prices, notaWords = []) => {
      void runner
        .run(() =>
          runtime.run('receiveOrder', {
            ...receiveInput(order.id, goods, counts, note, prices),
            notaWords: notaWords.map(({ itemId, text }) => ({ itemId, text })),
          }),
        )
        .then((result) => {
          if (result !== undefined) onDone();
        });
    },
  };
}

/** Fills in or fixes what a piece of one delivered part cost. */
export function usePriceStock(
  line: ReceiptCostRow,
  unitCost: number | null,
  onDone: () => void,
): {
  readonly runner: ActionRunner;
  /** Whether the price stands far from the one before it. */
  readonly odd: OddCostCheck;
  readonly save: () => void;
} {
  const inventory = useInventoryRuntime();
  const runner = useActionRunner();
  const odd = useOddCostCheck(
    [{ itemId: line.itemId, name: line.name, unitCost }],
    line.movementId,
  );
  return {
    runner,
    odd,
    save: () => {
      if (unitCost === null || !odd.passes()) return;
      void runner
        .run(() => inventory.run('priceStock', { movementId: line.movementId, unitCost }))
        .then((result) => {
          if (result !== undefined) onDone();
        });
    },
  };
}

/** Records a new supplier bill or saves a corrected one. */
export function useSaveBill(
  draft: BillDraft,
  at: number,
  billId: string | undefined,
  onDone: (billId: string) => void,
): {
  readonly runner: ActionRunner;
  /** The bill that already has this nota's number, said under it; null while none was met. */
  readonly notaTaken: { readonly text: string; readonly billId: string | null } | null;
  /** What still keeps the bill from being saved. */
  readonly gap: PurchasingKey | null;
  /** Which prices stand far from the last ones. */
  readonly odd: OddCostCheck;
  /** The day it is due by its terms. */
  readonly due: ReturnType<typeof dueOnOf>;
  readonly save: () => void;
} {
  const runtime = usePurchasingRuntime();
  const runner = useActionRunner();
  const gap = billGap(draft, at);
  const odd = useOddCostCheck(
    draft.lines.map((line) => ({
      itemId: line.itemId,
      name: line.name,
      unitCost: draftUnitCost(line),
    })),
  );
  const refused = refusedAtField(runner, 'purchasing.refusal.notaUsed');
  // The refusal was about the nota as typed then: another number or supplier is not refused yet.
  const nota = `${draft.supplierId ?? ''}:${draft.supplierRef.trim()}`;
  const [tried, setTried] = useState<string | null>(null);
  const taken = refused.shown && tried === nota;
  const holder = usePurchasingQuery(
    async (rt) => {
      if (!taken) return null;
      const { rows } = await rt.query('listBills', {
        filter: 'open',
        supplierIds: draft.supplierId === null ? [] : [draft.supplierId],
        text: draft.supplierRef.trim(),
      });
      const same = draft.supplierRef.trim().toLowerCase();
      return rows.find((bill) => bill.supplierRef?.trim().toLowerCase() === same) ?? null;
    },
    `notaTaken:${String(taken)}:${nota}`,
  );
  const held = holder.status === 'ready' ? holder.data : null;
  return {
    runner: refused.runner,
    notaTaken: !taken
      ? null
      : held === null
        ? { text: tp('purchasing.refusal.notaUsed'), billId: null }
        : {
            text: tp('purchasing.bill.notaTaken', { number: keepCodeWhole(held.billNumber) }),
            billId: held.id,
          },
    gap,
    odd,
    due: dueOnOf(draft, at),
    save: () => {
      if (gap !== null || !odd.passes()) return;
      const input = billInput(draft, at);
      setTried(nota);
      void runner
        .run(async () =>
          billId === undefined
            ? (await runtime.run('recordBill', input)).billId
            : (await runtime.run('editBill', { billId, ...input })).billId,
        )
        .then((saved) => {
          if (saved !== undefined) onDone(saved);
        });
    },
  };
}

/** Voids a bill entered by mistake, with why. */
export function useVoidBill(
  bill: BillDetailRow,
  onDone: () => void,
): {
  readonly runner: ActionRunner;
  readonly reason: string;
  readonly setReason: (reason: string) => void;
  readonly save: () => void;
} {
  const runtime = usePurchasingRuntime();
  const runner = useActionRunner();
  const [reason, setReason] = useState('');
  return {
    runner,
    reason,
    setReason,
    save: () => {
      void runner
        .run(() => runtime.run('voidBill', { billId: bill.id, reason }))
        .then((result) => {
          if (result !== undefined) onDone();
        });
    },
  };
}

/**
 * Voids a credit note entered wrong, with why: the result it was recorded with goes too, so its
 * parts count as still at the supplier and are settled again with the right credit.
 */
export function useVoidSupplierCredit(
  credit: ReturnCreditRow,
  onDone: () => void,
): {
  readonly runner: ActionRunner;
  readonly reason: string;
  readonly setReason: (reason: string) => void;
  readonly save: () => void;
} {
  const runtime = usePurchasingRuntime();
  const runner = useActionRunner();
  const [reason, setReason] = useState('');
  return {
    runner,
    reason,
    setReason,
    save: () => {
      void runner
        .run(() => runtime.run('voidSupplierCredit', { creditId: credit.id, reason }))
        .then((result) => {
          if (result !== undefined) onDone();
        });
    },
  };
}

/** A step that takes back something on a return, with why. */
export interface UndoReturnForm {
  readonly runner: ActionRunner;
  readonly reason: string;
  readonly setReason: (reason: string) => void;
  /** What the step is called, and its button: "Batalkan hasil retur". */
  readonly action: string;
  /** What it takes back, on one line: "Diganti: 2 pcs". */
  readonly title: string;
  /** Its parts, as the history names them. */
  readonly summary: string;
  /** Some of its parts have left the store, so it cannot be undone: `consequence` says so. */
  readonly blocked: boolean;
  readonly consequence: string;
  readonly ready: boolean;
  readonly save: () => void;
}

/** What to take back on a return: one answer entered wrong, or the whole return. */
export type ReturnUndo =
  | { readonly kind: 'undoAnswer'; readonly answer: ReturnSettlementRow }
  | { readonly kind: 'cancel'; readonly shippingPaid: boolean };

/**
 * Undoes a supplier's answer entered wrong (its parts leave the store and are out again), or cancels
 * a return recorded by mistake (its parts are back where they were kept). Both say why.
 */
export function useUndoReturn(
  row: ReturnDetailRow,
  undo: ReturnUndo,
  onDone: () => void,
): UndoReturnForm {
  const runtime = usePurchasingRuntime();
  const runner = useActionRunner();
  const [reason, setReason] = useState('');
  const answer = undo.kind === 'undoAnswer' ? undo.answer : null;
  const blocked = answer !== null && !answer.reversible;
  return {
    runner,
    reason,
    setReason,
    action: tp(answer === null ? 'purchasing.return.cancel' : 'purchasing.return.undo'),
    title:
      answer === null
        ? tp('purchasing.return.parts', { count: row.sent })
        : tp('purchasing.return.historyTitle', {
            outcome: tp(OUTCOME_LABEL[answer.outcome]),
            count: answer.lines.reduce((sum, line) => sum + line.qty, 0),
          }),
    summary: receiptItemsLine(
      answer ?? { lines: row.lines.map((line) => ({ ...line, qty: line.sent })) },
    ),
    blocked,
    consequence:
      undo.kind === 'cancel'
        ? cancelReturnText(row, undo.shippingPaid)
        : tp(
            blocked
              ? 'purchasing.return.undoBlocked'
              : undo.answer.outcome === 'replaced'
                ? 'purchasing.return.undoReplaced'
                : undo.answer.outcome === 'unbilled'
                  ? 'purchasing.return.undoUnbilled'
                  : 'purchasing.return.undoRefused',
          ),
    ready: !blocked && reason.trim() !== '',
    save: () => {
      void runner
        .run(async () => {
          if (answer === null) await runtime.run('cancelReturn', { returnId: row.id, reason });
          else {
            await runtime.run('undoReturnAnswer', {
              returnId: row.id,
              settlementId: answer.id,
              reason,
            });
          }
          return true;
        })
        .then((result) => {
          if (result !== undefined) onDone();
        });
    },
  };
}

/** Voids a delivery received by mistake, with why: its parts leave stock and the order waits again. */
export function useVoidReceipt(
  order: OrderDetailRow,
  receipt: ReceiptRow | null,
  onDone: () => void,
): {
  readonly runner: ActionRunner;
  readonly reason: string;
  readonly setReason: (reason: string) => void;
  /** When the delivery came, never split ("21/07/2026 03.01"); empty until one is chosen. */
  readonly when: string;
  /** Which delivery on one line, where there is room (the PC): "PO-W4M-0003 · 21/07/2026 03.01". */
  readonly reference: string;
  /** What the delivery brought, as the confirm names it ("LCD Redmi Note 10 × 2"). */
  readonly summary: string;
  /** Some of its parts have left stock, so it cannot be voided: `consequence` says so. */
  readonly blocked: boolean;
  /** What voiding it does, or why it cannot be, in one sentence. */
  readonly consequence: string;
  /** A save waits for the delivery and the reason. */
  readonly ready: boolean;
  readonly save: () => void;
} {
  const runtime = usePurchasingRuntime();
  const runner = useActionRunner();
  const [reason, setReason] = useState('');
  const when = receipt === null ? '' : receiptWhen(receipt);
  const blocked = receipt !== null && !receipt.reversible;
  return {
    runner,
    reason,
    setReason,
    when,
    reference: joinFactsWhole([order.orderNumber, when]),
    summary: receipt === null ? '' : receiptItemsLine(receipt),
    blocked,
    consequence:
      receipt === null
        ? ''
        : blocked
          ? tp('purchasing.receiptVoid.blocked')
          : tp('purchasing.receiptVoid.hint', { count: receiptCount(receipt) }),
    ready: receipt !== null && !blocked && reason.trim() !== '',
    save: () => {
      if (receipt === null) return;
      void runner
        .run(() => runtime.run('voidReceipt', { orderId: order.id, receiptId: receipt.id, reason }))
        .then((result) => {
          if (result !== undefined) onDone();
        });
    },
  };
}

export interface SupplierForm {
  readonly runner: ActionRunner;
  readonly name: string;
  readonly setName: (name: string) => void;
  /** Another supplier has this name, said under it. */
  readonly nameTaken: string | undefined;
  readonly phone: string;
  readonly setPhone: (phone: string) => void;
  readonly note: string;
  readonly setNote: (note: string) => void;
  /** The details as they would be saved: trimmed, empty ones null. */
  readonly details: {
    readonly name: string;
    readonly phone: string | null;
    readonly note: string | null;
  };
  /**
   * "Garansi supplier": the days typed, digits only; null for whoever does not buy, who neither
   * sees nor sets them.
   */
  readonly warranty: {
    readonly text: string;
    readonly setText: (text: string) => void;
    /** More days than a warranty can run. */
    readonly invalid: boolean;
  } | null;
  /** The typed details or days differ from the supplier's (or a new one has any). */
  readonly changed: boolean;
  /** Adds the supplier, or saves it with `archived`. */
  readonly save: (archived: boolean) => void;
  /** The confirm before archiving it, naming the supplier as it was saved. */
  readonly archiveCopy: { readonly title: string; readonly message: string };
}

/**
 * `onDone` gets the saved supplier and what happened in words: saved, archived or back in use.
 */
export function useSupplierForm(
  supplier: SupplierRow | undefined,
  /** `archived`: the supplier was just taken off the list, so its page is no place to stay. */
  onDone: (supplierId: string, notice: string, archived: boolean) => void,
): SupplierForm {
  const runtime = usePurchasingRuntime();
  const { runner, shown: nameTaken } = refusedAtField(
    useActionRunner(),
    'purchasing.refusal.supplierNameUsed',
  );
  const still = useSupplierStill(supplier?.archived === false ? supplier.id : null);
  const [name, setName] = useState(supplier?.name ?? '');
  const [phone, setPhone] = useState(supplier?.phone ?? '');
  const [note, setNote] = useState(supplier?.note ?? '');
  const details = { name: name.trim(), phone: phone.trim() || null, note: note.trim() || null };
  /**
   * The new supplier once added, with the details saved: a try whose days failed after it goes on
   * with that one.
   */
  const added = useRef<{ readonly supplierId: string; readonly details: string } | null>(null);
  const setsWarranty = runtime.hasPermission(PURCHASING_PERMISSION.buy);
  const [warranty, setWarranty] = useState(warrantyText(supplier?.warrantyDays ?? null));
  const days = warrantyDaysOf(warranty);
  const warrantyChanged = setsWarranty && days !== (supplier?.warrantyDays ?? null);
  const detailsChanged =
    details.name !== (supplier?.name ?? '') ||
    details.phone !== (supplier?.phone ?? null) ||
    details.note !== (supplier?.note ?? null);
  const changed = detailsChanged || warrantyChanged;
  return {
    runner,
    name,
    nameTaken: nameTaken ? tp('purchasing.refusal.supplierNameUsed') : undefined,
    setName: (next) => {
      setName(next);
      if (nameTaken) runner.clearError();
    },
    phone,
    setPhone,
    note,
    setNote,
    details,
    warranty: setsWarranty
      ? {
          text: warranty,
          setText: (text) => setWarranty(text.replace(/\D/g, '').slice(0, 4)),
          invalid: days !== null && days > MAX_WARRANTY_DAYS,
        }
      : null,
    changed,
    save: (archived) => {
      // Read before saving: a store that changes the row in place has already moved it after.
      const was = supplier?.archived ?? false;
      void runner
        .run(async () => {
          // The details are saved only when they or the archive changed: days alone are their own
          // record, which whoever buys may set without editing the supplier.
          const text = JSON.stringify(details);
          const saved = supplier?.id ?? added.current?.supplierId;
          const edited =
            supplier === undefined
              ? added.current?.details !== text
              : detailsChanged || archived !== was;
          const supplierId =
            saved === undefined
              ? (await runtime.run('addSupplier', details)).supplierId
              : edited
                ? (await runtime.run('editSupplier', { supplierId: saved, archived, ...details }))
                    .supplierId
                : saved;
          if (supplier === undefined) added.current = { supplierId, details: text };
          if (warrantyChanged) await runtime.run('setSupplierWarranty', { supplierId, days });
          return supplierId;
        })
        .then((supplierId) => {
          if (supplierId === undefined) return;
          onDone(
            supplierId,
            tp(
              archived === was
                ? 'purchasing.done.supplierSaved'
                : archived
                  ? 'purchasing.done.supplierArchived'
                  : 'purchasing.done.supplierRestored',
            ),
            archived && !was,
          );
        });
    },
    archiveCopy: {
      title: tp('purchasing.supplier.archiveTitle', { name: supplier?.name ?? '' }),
      message: [...still, tp('purchasing.supplier.archiveMessage')].join(' '),
    },
  };
}

/**
 * What this store still has running with a supplier, a sentence each, so archiving them says it
 * first: bills and Titip jual to pay, their goods here, and returns they still hold.
 */
function useSupplierStill(supplierId: string | null): readonly string[] {
  const runtime = usePurchasingRuntime();
  const readsBills = opensBills(runtime);
  const buys = buysParts(runtime);
  const receives = runtime.hasPermission(INVENTORY_PERMISSION.receive);
  const query = usePurchasingQuery(
    async (rt): Promise<readonly string[]> => {
      if (supplierId === null) return [];
      const [credit, titip, returns] = await Promise.all([
        readsBills ? rt.query('supplierCredit', { supplierId }) : null,
        receives ? rt.query('supplierConsignment', { supplierId }) : null,
        buys
          ? rt.query('listReturns', { filter: 'open', supplierIds: [supplierId], limit: 1 })
          : null,
      ]);
      const billed = credit?.rows[0]?.owed ?? 0;
      const owed = titip?.rows[0]?.money?.owed ?? 0;
      const goods = (titip?.rows[0]?.items ?? []).reduce(
        (sum, item) => sum + Math.max(0, item.onHand) + Math.max(0, item.rusak),
        0,
      );
      const out = returns?.total ?? 0;
      return [
        ...(billed > 0
          ? [tp('purchasing.supplier.still.bills', { amount: formatMoney(billed) })]
          : []),
        ...(owed > 0
          ? [tp('purchasing.supplier.still.consignment', { amount: formatMoney(owed) })]
          : []),
        ...(goods > 0 ? [tp('purchasing.supplier.still.goods', { count: goods })] : []),
        ...(out > 0 ? [tp('purchasing.supplier.still.returns', { count: out })] : []),
      ];
    },
    `supplierStill:${supplierId ?? ''}:${String(readsBills)}:${String(receives)}:${String(buys)}`,
  );
  return query.status === 'ready' ? query.data : [];
}

/** Warranty days as their field shows them: empty for none. */
export function warrantyText(days: number | null): string {
  return days === null ? '' : String(days);
}

/** The days a warranty field holds: null when empty or zero (no warranty). */
export function warrantyDaysOf(text: string): number | null {
  const days = Number.parseInt(text, 10);
  return Number.isFinite(days) && days > 0 ? days : null;
}

// ── supplier returns ───────────────────────────────────────────────────────────────────────────

/** Sends parts back to a supplier; they leave stock (or Rusak) at once. */
export function useSendReturn(onDone: (returnId: string) => void): {
  readonly runner: ActionRunner;
  readonly send: (draft: ReturnDraft) => void;
} {
  const runtime = usePurchasingRuntime();
  const runner = useActionRunner();
  return {
    runner,
    send: (draft) => {
      if (returnProblem(draft) !== null) return;
      void runner
        .run(async () => (await runtime.run('sendReturn', returnInput(draft))).returnId)
        .then((returnId) => {
          if (returnId !== undefined) onDone(returnId);
        });
    },
  };
}

export interface SettleReturnForm {
  readonly runner: ActionRunner;
  readonly draft: SettleReturnDraft;
  readonly set: (change: Partial<SettleReturnDraft>) => void;
  readonly setCount: (itemId: string, qty: number) => void;
  /** The answers offered (return-form.ts `returnOutcomes`). */
  readonly outcomes: readonly ReturnAnswer[];
  /** The supplier's bills still owed, which a credit can lower; empty until read. */
  readonly bills: readonly BillRow[];
  readonly problem: SettleReturnProblem | null;
  readonly dirty: boolean;
  readonly save: () => void;
}

/** What came of some of a return's parts: replaced, refused, or credited against a bill. */
export function useSettleReturn(row: ReturnDetailRow, onDone: () => void): SettleReturnForm {
  const runtime = usePurchasingRuntime();
  const runner = useActionRunner();
  const [start] = useState(() => settleReturnStart(row));
  const [draft, setDraft] = useState<SettleReturnDraft>(start);
  const canCredit = runtime.hasPermission(PURCHASING_PERMISSION.bills);
  const owed = usePurchasingQuery(
    async (rt) =>
      canCredit
        ? (await rt.query('listBills', { filter: 'unpaid', limit: 500, offset: 0 })).rows.filter(
            (bill) => bill.supplierId === row.supplierId,
          )
        : [],
    `returnBills:${row.supplierId}:${String(canCredit)}`,
  );
  const order = usePurchasingQuery(
    async (rt) => {
      const { orderId } = row;
      if (!canCredit || orderId === null) return null;
      const [found, bills] = await Promise.all([
        rt.query('getOrder', { orderId }),
        rt.query('orderBills', { orderId, except: null }),
      ]);
      if (found.rows[0] === undefined) return null;
      const billed = new Map<string, number>();
      for (const line of bills.rows.flatMap((bill) => bill.lines)) {
        billed.set(line.itemId, (billed.get(line.itemId) ?? 0) + linePieces(line));
      }
      return { goods: orderGoods(found.rows[0]), billed: bills.rows.length === 0 ? null : billed };
    },
    `returnOrder:${row.id}:${String(canCredit)}`,
  );
  return {
    runner,
    draft,
    set: (change) => setDraft((now) => ({ ...now, ...change })),
    setCount: (itemId, qty) =>
      setDraft((now) => ({ ...now, counts: { ...now.counts, [itemId]: qty } })),
    outcomes: returnOutcomes(row, canCredit, order.status === 'ready' ? order.data : null),
    bills: owed.status === 'ready' ? owed.data : [],
    problem: settleReturnProblem(row, draft),
    dirty: JSON.stringify(draft) !== JSON.stringify(start),
    save: () => {
      if (settleReturnProblem(row, draft) !== null) return;
      void runner
        .run(() => runtime.run('settleReturn', settleReturnInput(row, draft)))
        .then((result) => {
          if (result !== undefined) onDone();
        });
    },
  };
}
