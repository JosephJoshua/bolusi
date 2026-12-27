// The Kas board's reads, shared by the phone and the PC: the drawer, the day's records, the
// store's methods and what customers owe, each live, and the figures the board shows from them.
import { useState } from 'react';

import type { QueryState } from '../screen-kit/index.js';

import { useMoneyCategories } from './category-settings.js';
import { MONEY_PERMISSION } from './constants.js';
import {
  dayStart,
  differenceToSettle,
  drawerMoves,
  takenInto,
  moneyIn,
  nameBalances,
  seesExpected,
  splitOpenBalances,
  type DrawerMove,
  type MoneyIn,
  type NamedBalance,
  type OpenBalances,
} from './kas.js';
import { drawerState, type DrawerState } from './drawer-shift.js';
import { useCashDrawer, type CashDrawer } from './drawers.js';
import type {
  MoneyCategoryLists,
  CashCountRow,
  CashDrawer as DrawerBook,
  DrawerRow,
  MoneyEntryRow,
  PaymentAccountRow,
} from './queries.js';
import { useMoneyQuery, useMoneyRuntime } from './runtime.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/** A read this person may not make shows nothing, rather than a locked section. */
function readyOr<T>(query: QueryState<T>): T | null {
  return query.status === 'ready' ? query.data : null;
}

/** Another drawer's difference waiting to be settled. */
export interface OtherDifference {
  readonly drawer: DrawerRow;
  readonly count: CashCountRow;
}

/**
 * Every active drawer's counted difference still to settle, for whoever settles them; `except` is
 * the drawer shown on its own (this device's). A store visit lists them all (`except` null).
 */
export function useDrawerDifferences(
  except: string | null,
  nonce = '',
): readonly OtherDifference[] {
  const runtime = useMoneyRuntime();
  const maySettle = runtime.hasPermission(MONEY_PERMISSION.adjustCash);
  const found = useMoneyQuery(
    async (rt) => {
      if (!maySettle) return [];
      const rows = (await rt.query('drawers', {})).rows.filter(
        (row) => row.active && row.ref !== except,
      );
      const waiting: OtherDifference[] = [];
      for (const row of rows) {
        const book = (await rt.query('cashDrawer', { drawer: row.ref })).rows[0];
        const count = book === undefined ? null : differenceToSettle(book.counts);
        if (count !== null) waiting.push({ drawer: row, count });
      }
      return waiting;
    },
    `differences:${String(except)}:${String(maySettle)}${nonce}`,
  );
  return readyOr(found) ?? [];
}

export interface KasDay {
  /** The drawer this device takes cash into, and the others this person may switch to. */
  readonly cash: CashDrawer;
  /** Every drawer of the store, for naming records (`accountLabel`). */
  readonly drawers: readonly DrawerRow[];
  /** The drawer read itself, for its loading state. */
  readonly drawerQuery: QueryState<DrawerBook | null>;
  readonly drawer: DrawerBook | null;
  readonly accounts: readonly PaymentAccountRow[];
  /** The day's records have loaded (and this person may read them). */
  readonly entriesReady: boolean;
  readonly moneyIn: MoneyIn;
  readonly moves: readonly DrawerMove[];
  /** The business's categories, for naming costs and other income. */
  readonly categories: MoneyCategoryLists;
  readonly open: OpenBalances<NamedBalance>;
  /**
   * The store's other drawers whose latest count still waits to be settled, for whoever settles:
   * Perlu dicek counts them all, so Kas shows them all, without switching this device's drawer.
   */
  readonly otherDifferences: readonly OtherDifference[];
  /** The latest count's difference an owner still has to settle. */
  readonly difference: CashCountRow | null;
  /** Whether the drawer is open or closed; null while it loads. */
  readonly state: DrawerState | null;
  /** Reads it all again, after a read failed. */
  readonly retry: () => void;
  readonly may: {
    readonly read: boolean;
    readonly count: boolean;
    readonly move: boolean;
    readonly settle: boolean;
    /** Sees what should be in the drawer; otherwise counts blind (`seesExpected`). */
    readonly seeExpected: boolean;
    readonly receive: boolean;
    /** Gives money back that still waits for an owner to look (`OpenBalanceRow.awaiting`). */
    readonly refund: boolean;
  };
}

export function useKasDay(now: () => number): KasDay {
  const runtime = useMoneyRuntime();
  const can = (permission: string) => runtime.hasPermission(permission);
  // Read each render, so a board shown again the next morning reads the new day.
  const today = dayStart(now());
  const [nonce, setNonce] = useState(0);
  const again = `:${String(nonce)}`;
  const cash = useCashDrawer();
  const drawerQuery = useMoneyQuery(
    async (rt) => (await rt.query('cashDrawer', { drawer: cash.ref })).rows[0] ?? null,
    `drawer:${cash.ref}${again}`,
  );
  const drawers = useMoneyQuery(
    async (rt) => (await rt.query('drawers', { includeInactive: true })).rows,
    `drawers${again}`,
  );
  const entries = useMoneyQuery(
    async (rt) => {
      // Every record of the day, however busy it was: the totals are sums over all of them.
      const rows: MoneyEntryRow[] = [];
      let cursor: string | undefined;
      do {
        const page = await rt.query('moneyEntries', {
          from: today,
          to: today + DAY_MS,
          limit: 500,
          ...(cursor === undefined ? {} : { cursor }),
        });
        rows.push(...page.rows);
        cursor = page.nextCursor ?? undefined;
      } while (cursor !== undefined);
      return rows;
    },
    `entries:${String(today)}${again}`,
  );
  const accounts = useMoneyQuery(
    async (rt) => (await rt.query('paymentAccounts', { includeInactive: true })).rows,
    `accounts${again}`,
  );
  const balances = useMoneyQuery(async (rt) => {
    const { rows } = await rt.query('openBalances', {});
    return nameBalances(
      rows,
      await rt.customersOf(rows.map((row) => ({ kind: row.documentKind, id: row.documentId }))),
    );
  }, `open${again}`);

  const maySettle = can(MONEY_PERMISSION.adjustCash);
  const others = useDrawerDifferences(cash.ref, again);

  const categories = useMoneyCategories();
  const drawer = readyOr(drawerQuery);
  const todayEntries = readyOr(entries) ?? [];
  const storeDrawers = readyOr(drawers) ?? [];
  return {
    cash,
    drawers: storeDrawers,
    drawerQuery,
    drawer,
    accounts: readyOr(accounts) ?? [],
    entriesReady: entries.status === 'ready',
    moneyIn: moneyIn(todayEntries, takenInto(cash.ref, storeDrawers)),
    moves: drawerMoves(todayEntries, cash.ref, categories, storeDrawers, readyOr(accounts) ?? []),
    categories,
    open: splitOpenBalances(readyOr(balances) ?? []),
    difference: drawer === null ? null : differenceToSettle(drawer.counts),
    otherDifferences: others,
    state: drawer === null ? null : drawerState(drawer, now()),
    retry: () => setNonce((n) => n + 1),
    may: {
      read: can(MONEY_PERMISSION.read),
      count: can(MONEY_PERMISSION.countCash),
      move: can(MONEY_PERMISSION.moveCash),
      settle: maySettle,
      // Who counts blind does not see the drawer's figure here either, or the count would copy it.
      seeExpected: seesExpected(can, (permission) => runtime.limitOf(permission)),
      receive: can(MONEY_PERMISSION.receive),
      refund: can(MONEY_PERMISSION.refund),
    },
  };
}
