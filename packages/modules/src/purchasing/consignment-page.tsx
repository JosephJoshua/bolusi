// A supplier's Titip jual, shared by the phone and the PC: the section on the supplier's page, the
// two visits ("Terima barang titip jual", "Ambil kembali"), the statement's period and paying what
// is owed. The screens only draw them; the commands and rules decide again.
import { formatDay, formatMoney, joinFactsWhole } from '@bolusi/i18n';
import { useState } from 'react';

import { INVENTORY_PERMISSION, MAX_MOVEMENT_QTY, type StockPlace } from '../inventory/constants.js';
import { useActionRunner, type ActionRunner, type QueryState } from '../screen-kit/index.js';
import { piecesGone } from './consignment-message.js';
import type {
  ConsignmentDebtRow,
  ConsignmentItemRow,
  ConsignmentVisitRow,
  SupplierConsignmentRow,
} from './consignment/queries.js';
import { MAX_PURCHASING_NOTE, PURCHASING_PERMISSION, opensBills } from './constants.js';
import { tp, type PurchasingKey } from './i18n.js';
import { usePurchasingQuery, usePurchasingRuntime } from './runtime.js';

export type ConsignmentDirection = 'in' | 'out';

export interface SupplierConsignment {
  /** Null for whoever may not count deliveries in: they see no Titip jual here. */
  readonly query: QueryState<SupplierConsignmentRow | null>;
  /** Whether this person records visits (the same people who receive deliveries). */
  readonly canMove: boolean;
  /** Whether this person pays suppliers, so "Bayar" is offered on what is owed. */
  readonly canPay: boolean;
}

/**
 * Where a statement starts: the last payment for Titip jual, the last one that left nothing owed
 * (what the supplier's page shows behind the amount), the very start, or a moment.
 */
export type StatementSince = 'lastPayment' | 'unpaid' | 'start' | number;

/** One supplier's Titip jual at this store, counted from `since`. */
export function useSupplierConsignment(
  supplierId: string,
  /** Null asks for nothing (a statement whose start day is not picked yet). */
  since: StatementSince | null,
  reloadNonce: number,
): SupplierConsignment {
  const runtime = usePurchasingRuntime();
  const canMove = runtime.hasPermission(INVENTORY_PERMISSION.receive);
  const query = usePurchasingQuery(
    async (rt) =>
      canMove && since !== null
        ? ((await rt.query('supplierConsignment', { supplierId, since })).rows[0] ?? null)
        : null,
    `supplierConsignment:${supplierId}:${String(since)}:${String(canMove)}:${String(reloadNonce)}`,
  );
  return {
    query,
    canMove,
    canPay: runtime.hasPermission(PURCHASING_PERMISSION.paySuppliers),
  };
}

/** Whom the store still owes for Titip jual, for whoever reads the bills; empty until read. */
export function useConsignmentDebts(): readonly ConsignmentDebtRow[] {
  const reads = opensBills(usePurchasingRuntime());
  const query = usePurchasingQuery(
    async (rt) => (reads ? (await rt.query('consignmentDebts', {})).rows : []),
    `consignmentDebts:${String(reads)}`,
  );
  return query.status === 'ready' ? query.data : [];
}

const whole = (text: string): string => text.replaceAll(' ', '\u00A0');

/** Whether this supplier's page has a Titip jual section: goods of theirs, or money paid for some. */
export function hasConsignment(
  consignment: SupplierConsignmentRow | null,
): consignment is SupplierConsignmentRow {
  return consignment !== null && (consignment.items.length > 0 || consignment.payments.length > 0);
}

/** "Stok 14", "Rusak 1", "Harga setor Rp 15.000": an item's facts, each kept on one line. */
export function consignmentItemFacts(item: ConsignmentItemRow): string[] {
  return [
    item.theirs ? tp('purchasing.consignment.stock', { count: item.onHand }) : '',
    item.rusak === 0 ? '' : tp('purchasing.consignment.rusak', { count: item.rusak }),
    item.payout === null
      ? ''
      : tp('purchasing.consignment.payoutEach', { amount: formatMoney(item.payout) }),
  ]
    .filter((fact) => fact !== '')
    .map(whole);
}

function goneText(item: Pick<ConsignmentItemRow, 'gone' | 'missing'>): string {
  const { sold, lost } = piecesGone(item);
  if (lost === 0) return tp('purchasing.consignment.sold', { count: sold });
  return sold === 0
    ? tp('purchasing.consignment.lost', { count: lost })
    : tp('purchasing.consignment.soldLost', { count: sold, lost });
}

/**
 * "Terjual 6" (or "Terjual 4, hilang 2") and what those pieces come to, for whoever reads costs;
 * null when none are gone in the period. "Dikembalikan pelanggan 1" when more came back than went.
 */
export function consignmentSoldLine(
  item: ConsignmentItemRow,
): { readonly label: string; readonly amount: string } | null {
  if (item.gone === null || item.amount === null || (item.gone === 0 && item.amount === 0)) {
    return null;
  }
  return {
    label: whole(
      item.gone < 0 ? tp('purchasing.consignment.cameBack', { count: -item.gone }) : goneText(item),
    ),
    amount: formatMoney(item.amount),
  };
}

/**
 * What is left to pay as the section says it: "Belum dibayar" with the amount, "Lunas" when
 * nothing is, or what was paid beyond it.
 */
export function consignmentOwedFact(money: NonNullable<SupplierConsignmentRow['money']>): {
  readonly label: string;
  readonly amount: number | null;
} {
  if (money.owed > 0) return { label: tp('purchasing.consignment.owed'), amount: money.owed };
  if (money.ahead > 0) return { label: tp('purchasing.consignment.ahead'), amount: money.ahead };
  return { label: tp('purchasing.consignment.settled'), amount: null };
}

/** "Terima 36 barang" with its day and who recorded it. */
export function consignmentVisitLine(visit: ConsignmentVisitRow): {
  readonly title: string;
  readonly meta: string;
} {
  return {
    title: tp(
      visit.direction === 'in'
        ? 'purchasing.consignment.visitIn'
        : 'purchasing.consignment.visitOut',
      { count: visit.pieces },
    ),
    meta: joinFactsWhole([formatDay(visit.at), visit.userName ?? '', visit.note ?? ''], 40),
  };
}

// ── A visit ────────────────────────────────────────────────────────────────────────────────────

export interface VisitLine {
  /** The item, and for a take-back the place its pieces leave. */
  readonly key: string;
  readonly itemId: string;
  readonly place: StockPlace;
  readonly name: string;
  /** Under the name: what the place holds now. */
  readonly detail: string;
  readonly qty: number;
  /** The most the line takes: what the place holds for a take-back. */
  readonly max: number;
}

export interface ConsignmentVisitForm {
  readonly runner: ActionRunner;
  readonly lines: readonly VisitLine[];
  readonly setQty: (key: string, qty: number) => void;
  readonly note: string;
  readonly setNote: (note: string) => void;
  /** Every piece on the visit. */
  readonly pieces: number;
  /** What still keeps it from being saved, as the screen says it. */
  readonly gap: string | null;
  readonly dirty: boolean;
  readonly primaryLabel: string;
  readonly save: () => void;
}

function visitLines(
  direction: ConsignmentDirection,
  listed: readonly ConsignmentItemRow[],
): Omit<VisitLine, 'qty'>[] {
  // Only what is still their Titip jual comes in or goes back.
  const items = listed.filter((item) => item.theirs);
  if (direction === 'in') {
    return items.map((item) => ({
      key: item.itemId,
      itemId: item.itemId,
      place: 'stock' as const,
      name: item.name,
      detail: tp('purchasing.consignment.stockNow', { count: item.onHand }),
      max: MAX_MOVEMENT_QTY,
    }));
  }
  // Only what is here can go back: from the shelf, and from Rusak apart.
  return items.flatMap((item) => [
    ...(item.onHand > 0
      ? [
          {
            key: `${item.itemId}:stock`,
            itemId: item.itemId,
            place: 'stock' as const,
            name: item.name,
            detail: tp('purchasing.consignment.fromStock', { count: item.onHand }),
            max: item.onHand,
          },
        ]
      : []),
    ...(item.rusak > 0
      ? [
          {
            key: `${item.itemId}:rusak`,
            itemId: item.itemId,
            place: 'rusak' as const,
            name: item.name,
            detail: tp('purchasing.consignment.fromRusak', { count: item.rusak }),
            max: item.rusak,
          },
        ]
      : []),
  ]);
}

/** A visit's lines by item, in order: a take-back lists an item's shelf and Rusak under one name. */
export function visitGroups(
  lines: readonly VisitLine[],
): { readonly itemId: string; readonly name: string; readonly lines: VisitLine[] }[] {
  const groups: { itemId: string; name: string; lines: VisitLine[] }[] = [];
  for (const line of lines) {
    const last = groups.at(-1);
    if (last?.itemId === line.itemId) last.lines.push(line);
    else groups.push({ itemId: line.itemId, name: line.name, lines: [line] });
  }
  return groups;
}

/** Counting in what the supplier left, or handing back what did not sell. */
export function useConsignmentVisit(
  direction: ConsignmentDirection,
  supplierId: string,
  items: readonly ConsignmentItemRow[],
  onDone: () => void,
): ConsignmentVisitForm {
  const runtime = usePurchasingRuntime();
  const runner = useActionRunner();
  const [qtys, setQtys] = useState<Readonly<Record<string, number>>>({});
  const [note, setNote] = useState('');
  const lines = visitLines(direction, items).map((line) => ({
    ...line,
    qty: Math.min(qtys[line.key] ?? 0, line.max),
  }));
  const filled = lines.filter((line) => line.qty > 0);
  const pieces = filled.reduce((sum, line) => sum + line.qty, 0);
  const gap = pieces === 0 ? tp('purchasing.consignment.gapNone') : null;
  const keys: Readonly<Record<ConsignmentDirection, readonly [PurchasingKey, PurchasingKey]>> = {
    in: ['purchasing.consignment.receiveAction', 'purchasing.consignment.receiveSave'],
    out: ['purchasing.consignment.takeBackAction', 'purchasing.consignment.takeBackSave'],
  };
  return {
    runner,
    lines,
    setQty: (key, qty) => setQtys((now) => ({ ...now, [key]: Math.max(0, qty) })),
    note,
    setNote: (typed) => setNote(typed.slice(0, MAX_PURCHASING_NOTE)),
    pieces,
    gap,
    dirty: pieces > 0 || note.trim() !== '',
    primaryLabel: pieces === 0 ? tp(keys[direction][0]) : tp(keys[direction][1], { count: pieces }),
    save: () => {
      if (gap !== null || runner.busy) return;
      const trimmed = note.trim();
      const input = { supplierId, note: trimmed === '' ? null : trimmed };
      void runner
        .run(() =>
          direction === 'in'
            ? runtime.run('receiveConsignment', {
                ...input,
                lines: filled.map((line) => ({ itemId: line.itemId, qty: line.qty })),
              })
            : runtime.run('takeBackConsignment', {
                ...input,
                lines: filled.map((line) => ({
                  itemId: line.itemId,
                  qty: line.qty,
                  place: line.place,
                })),
              }),
        )
        .then((result) => {
          if (result !== undefined) onDone();
        });
    },
  };
}

// ── The statement's period ─────────────────────────────────────────────────────────────────────

export type StatementStart = 'lastPayment' | 'all' | 'other';

/** The starts offered: "Sejak bayar terakhir" only once Titip jual was ever paid. */
export function statementStarts(everPaid: boolean): readonly StatementStart[] {
  return everPaid ? ['lastPayment', 'all', 'other'] : ['all', 'other'];
}

export const STATEMENT_START_KEY: Readonly<Record<StatementStart, PurchasingKey>> = {
  lastPayment: 'purchasing.consignment.sinceLastPayment',
  all: 'purchasing.consignment.sinceStart',
  other: 'purchasing.consignment.sinceOther',
};

export interface StatementPeriod {
  /** The start picked; null until the person picks one (the last payment, else the start). */
  readonly start: StatementStart | null;
  readonly setStart: (start: StatementStart) => void;
  /** The day picked for "Tanggal lain" (its start), null until one is. */
  readonly day: number | null;
  readonly setDay: (day: number) => void;
  /** What `supplierConsignment` is asked for; null while "Tanggal lain" has no day yet. */
  readonly since: StatementSince | null;
}

export function useStatementPeriod(): StatementPeriod {
  const [start, setStart] = useState<StatementStart | null>(null);
  const [day, setDay] = useState<number | null>(null);
  return {
    start,
    setStart,
    day,
    setDay,
    since:
      start === null || start === 'lastPayment' ? 'lastPayment' : start === 'all' ? 'start' : day,
  };
}

/** The start the controls show as picked: the person's, else what the statement really used. */
export function statementStartShown(
  period: StatementPeriod,
  statement: Pick<SupplierConsignmentRow, 'lastPaidAt'> | null,
): StatementStart {
  if (period.start !== null && (period.start !== 'lastPayment' || statement?.lastPaidAt != null)) {
    return period.start;
  }
  return statement?.lastPaidAt != null ? 'lastPayment' : 'all';
}
