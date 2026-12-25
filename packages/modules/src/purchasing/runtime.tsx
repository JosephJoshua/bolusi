// The purchasing screens' runtime port (04 §7), as inventory's: screens read and write through the
// module's commands and queries, which the platform binds over the composed runtime. Picking the
// parts to order reads the parts list through the inventory runtime, provided beside this one.
import type { ReactNode } from 'react';

import type { ModulePort } from '@bolusi/core';

import type { SpendCheck } from '../money/spend-check.js';
import type { PurchasingModule } from './manifest.js';
import type { BillListFilter, BillRow } from './bills/queries.js';
import type { NotaReadOutcome } from './nota-match.js';
import type { OftenFaultyOutcome } from './often-faulty-outcome.js';
import type { OrderStage } from './constants.js';
import type { OrderFilter, OrderRow } from './queries.js';
import type { ReturnRow } from './returns/queries.js';
import {
  type PhotoCapture,
  type ThumbnailLoader,
  createRuntimeContext,
  useLiveQuery,
  type LiveSource,
  type QueryState,
} from '../screen-kit/index.js';

export type PurchasingRuntime = ModulePort<PurchasingModule> &
  LiveSource & {
    /** How the store signs its orders to suppliers (the slips' name); null when it has none. */
    readonly storeName?: (() => Promise<string | null>) | undefined;
    /** The camera, for the supplier's nota; absent ⇒ receiving offers no nota photo. */
    readonly capturePhoto?: PhotoCapture | undefined;
    /** Ask the server to read a nota photo kept on an order (docs/ai.md); absent ⇒ no reading. */
    readonly readNota?: ((mediaId: string) => Promise<NotaReadOutcome>) | undefined;
    /** Parts and suppliers that keep coming back faulty, from the server; absent ⇒ none said. */
    readonly oftenFaulty?: (() => Promise<OftenFaultyOutcome>) | undefined;
    /** What an order would do to the forecast (`MoneyPort.checkSpend`), the same people. */
    readonly checkSpend?: SpendCheck | undefined;
    /** Show a photo kept on an order, checked against its signed hash; absent ⇒ none is shown. */
    readonly loadPhoto?: ThumbnailLoader | undefined;
    /** The business's Gudangs other than this store, as the device last heard. */
    readonly gudangs: () => Promise<readonly GudangChoice[]>;
  };

/** A Gudang this store may owe for parts it sent. */
export interface GudangChoice {
  readonly id: string;
  readonly name: string;
}

const PurchasingRuntimeContext = createRuntimeContext<PurchasingRuntime>('purchasing');

export function PurchasingRuntimeProvider({
  runtime,
  children,
}: {
  readonly runtime: PurchasingRuntime;
  readonly children: ReactNode;
}): React.JSX.Element {
  return (
    <PurchasingRuntimeContext.Provider runtime={runtime}>
      {children}
    </PurchasingRuntimeContext.Provider>
  );
}

/**
 * Barang's own mount: its part pages also set a part's supplier warranty and pick the supplier it is
 * ordered from, wherever Belanja is wired. Null where this person has no Belanja here.
 */
export function WithPurchasing({
  runtime,
  children,
}: {
  readonly runtime: PurchasingRuntime | null;
  readonly children: ReactNode;
}): React.JSX.Element {
  return runtime === null ? (
    <>{children}</>
  ) : (
    <PurchasingRuntimeProvider runtime={runtime}>{children}</PurchasingRuntimeProvider>
  );
}

export const usePurchasingRuntime = PurchasingRuntimeContext.useRuntime;
/** The purchasing runtime where the app wires Belanja beside this screen; null elsewhere. */
export const useOptionalPurchasingRuntime = PurchasingRuntimeContext.useOptionalRuntime;

/** A purchasing read kept live across local and pulled changes (04 §7). */
export function usePurchasingQuery<TData>(
  run: (runtime: PurchasingRuntime) => Promise<TData>,
  key: string,
): QueryState<TData> {
  return useLiveQuery(usePurchasingRuntime(), run, key);
}

/**
 * The first `pages` pages of a list, re-read whole on each refresh so a live list stays complete.
 * One page at a time, as each query caps its page size.
 */
async function loadPages<TRow>(
  read: (
    offset: number,
  ) => Promise<{ readonly rows: readonly TRow[]; readonly nextCursor: string | null }>,
  pages: number,
): Promise<{ readonly rows: readonly TRow[]; readonly hasMore: boolean }> {
  let rows: TRow[] = [];
  let next: string | null = '0';
  for (let n = 0; n < pages && next !== null; n += 1) {
    const page: { readonly rows: readonly TRow[]; readonly nextCursor: string | null } = await read(
      Number(next),
    );
    rows = [...rows, ...page.rows];
    next = page.nextCursor;
  }
  return { rows, hasMore: next !== null };
}

/**
 * What a phone list narrows by: the words searched, the suppliers and (for orders) the stages picked,
 * and the days the order, bill or return was made on.
 */
export interface ListFind {
  readonly text: string;
  readonly supplierIds: readonly string[];
  readonly stages: readonly OrderStage[];
  readonly from: number | null;
  readonly before: number | null;
}

export const FIND_ALL: ListFind = {
  text: '',
  supplierIds: [],
  stages: [],
  from: null,
  before: null,
};

/** The first `pages` pages of orders. */
export const loadOrderPages = (
  rt: PurchasingRuntime,
  filter: OrderFilter,
  pages: number,
  pageSize: number,
  find: ListFind = FIND_ALL,
): Promise<{ readonly rows: readonly OrderRow[]; readonly hasMore: boolean }> =>
  loadPages(
    (offset) =>
      rt.query('listOrders', {
        filter,
        now: Date.now(),
        text: find.text,
        supplierIds: [...find.supplierIds],
        stages: [...find.stages],
        orderedFrom: find.from,
        orderedBefore: find.before,
        limit: pageSize,
        offset,
      }),
    pages,
  );

/**
 * The first `pages` pages of the store's bills in one of the list's views: still owed or overdue
 * (the soonest due first), or every bill with the void ones (the newest first).
 */
export const loadBillPages = (
  rt: PurchasingRuntime,
  filter: BillListFilter,
  today: number,
  pages: number,
  pageSize: number,
  find: ListFind = FIND_ALL,
): Promise<{ readonly rows: readonly BillRow[]; readonly hasMore: boolean }> =>
  loadPages(
    (offset) =>
      rt.query('listBills', {
        filter,
        today,
        orderId: null,
        text: find.text,
        supplierIds: [...find.supplierIds],
        billedFrom: find.from,
        billedBefore: find.before,
        limit: pageSize,
        offset,
      }),
    pages,
  );

/** The first `pages` pages of the store's supplier returns, the newest first. */
export const loadReturnPages = (
  rt: PurchasingRuntime,
  pages: number,
  pageSize: number,
  find: ListFind = FIND_ALL,
): Promise<{ readonly rows: readonly ReturnRow[]; readonly hasMore: boolean }> =>
  loadPages(
    (offset) =>
      rt.query('listReturns', {
        filter: 'all',
        text: find.text,
        supplierIds: [...find.supplierIds],
        sentFrom: find.from,
        sentBefore: find.before,
        limit: pageSize,
        offset,
      }),
    pages,
  );

/** The store's name for the order message; null while it loads or when it has none. */
export function useOrderStoreName(): string | null {
  const name = usePurchasingQuery(async (rt) => (await rt.storeName?.()) ?? null, 'storeName');
  return name.status === 'ready' ? name.data : null;
}
