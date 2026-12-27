/**
 * ItemsHome — the Barang place at the shell's Barang tab: the store's stock and, as further
 * sections, Belanja for whoever buys from suppliers, Kiriman for whoever sends or receives parts
 * between stores, and Stock opname for whoever counts the stock or runs and approves its counts. Every section stays mounted, so a filter or a half-written order or send is still
 * there after a look at another one. While a section has something
 * open it publishes its back to the shell, so hardware back closes it and the tabs step aside.
 */
import type { RecordOpener } from '@bolusi/modules/screen-kit';
import { Shown } from '@bolusi/modules/screen-kit/screens/leave-step';
import {
  InventoryRuntimeProvider,
  OpnameSurface,
  PartsSurface,
  TransfersSurface,
  ti,
  type InventoryRuntime,
  type OpnameShow,
} from '@bolusi/modules/inventory/screens';
import type { PlaceSections } from '@bolusi/modules/repair';
import {
  ArrivalsScreen,
  PurchasingRuntimeProvider,
  PurchasingSurface,
  tp,
  type PurchasingRuntime,
} from '@bolusi/modules/purchasing/screens';
import type { PartFilter } from '@bolusi/modules/inventory';
import { EMPTY_ORDER, type BelanjaTab, type OrderDraft } from '@bolusi/modules/purchasing';
import {
  usePlaceOpen,
  useReturnToOpener,
  type DiscardGuard,
  type DocumentPrinter,
  type PlaceOpen,
  type PlaceStep,
  useToastScope,
} from '@bolusi/modules/screen-kit';
import { SalesRuntimeProvider, type SalesRuntime } from '@bolusi/modules/sales/screens';
import type { StockAsk } from '@bolusi/modules/inventory/screens';
import { SegmentedControl, space } from '@bolusi/ui';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import type { SurfaceNav } from '../../navigation/surface.js';

/** The place's sections, and Barang datang, opened over them from Mulai. */
type Section = PlaceSections['items'] | 'arrivals';

/** What another place may open here: one stock view, or the orders. */
export type ItemsOpenTarget =
  | { readonly section: 'stock'; readonly stock: PartFilter }
  /** One part's page (a part whose buy price Laba rugi waits on). */
  | { readonly section: 'stock'; readonly part: string }
  | {
      readonly section: 'orders';
      readonly orders: BelanjaTab;
      /** One order opened over the list (a delivery Perlu dicek flagged). */
      readonly orderId?: string | undefined;
      /** A new order Tanya AI filled in, opened in the order form. */
      readonly newOrder?: OrderDraft | undefined;
      /** One supplier's page (from the search across places). */
      readonly supplierId?: string | undefined;
      /** One return to a supplier (an item's stock history). */
      readonly returnId?: string | undefined;
      /** One supplier's parts ready to claim, by `ClaimGroup.key` (Perlu dicek). */
      readonly claimsOf?: string | undefined;
      /** One supplier's bill (a card in the chat). */
      readonly billId?: string | undefined;
    }
  | { readonly section: 'arrivals' }
  | { readonly section: 'opname'; readonly show?: OpnameShow }
  | {
      readonly section: 'transfers';
      /** One Kiriman (an item's stock history). */
      readonly transferId?: string | undefined;
      /** What another store asked for (Tanya AI). */
      readonly requestId?: string | undefined;
    };

/** An ask of the Barang place; `within`: from one of its own pages, to go back to. */
export type ItemsOpen = PlaceOpen<ItemsOpenTarget> & { readonly within?: boolean };

/** Whether the ask opens one record's page; anything else shows a list, which stays. */
const opensPage = (target: ItemsOpenTarget): boolean =>
  'part' in target ||
  [
    target.section === 'orders' && (target.orderId ?? target.supplierId),
    target.section === 'orders' && (target.returnId ?? target.claimsOf ?? target.billId),
    target.section === 'opname' && typeof target.show === 'object' && target.show.opnameId,
    target.section === 'transfers' && (target.transferId ?? target.requestId),
  ].some((id) => typeof id === 'string');

export interface ItemsHomeProps {
  readonly inventory: InventoryRuntime;
  /** Opens the servisan or sale a stock movement was for, in its own place. */
  readonly openRecord?: RecordOpener | undefined;
  /** Belanja's runtime; its section shows only for whoever may buy. */
  readonly purchasing?: PurchasingRuntime | undefined;
  /** Selling's runtime: an item then shows its sell prices. */
  readonly sales?: SalesRuntime | null | undefined;
  /** Prints a stock opname's paper count sheet from this phone; null where it cannot print. */
  readonly printer: DocumentPrinter | null;
  readonly syncChip: ReactNode;
  readonly avatar: ReactNode;
  readonly onOpenSyncStatus: () => void;
  /** Published while a section has something open; null on its list. */
  readonly onRegisterSurfaceNav?: ((nav: SurfaceNav | null) => void) | undefined;
  /** Another place asks to show something here; a new nonce is a new ask. */
  readonly open?: ItemsOpen | null | undefined;
  /** Back from a record such an ask opened: to the place that asked, if one did. */
  readonly onReturn?: (() => void) | undefined;
  /** Stock other stores asked this one for and wait on, counted on Kiriman. */
  readonly requestsAsked?: number | undefined;
  /** The sections the place map shows here, Stok first. */
  readonly sections: readonly PlaceSections['items'][];
}

export function ItemsHome({
  inventory,
  purchasing,
  sales = null,
  printer,
  syncChip,
  avatar,
  onOpenSyncStatus,
  onRegisterSurfaceNav,
  open = null,
  onReturn,
  openRecord,
  requestsAsked = 0,
  sections: shown,
}: ItemsHomeProps): React.JSX.Element {
  const buys = shown.includes('orders');
  const moves = shown.includes('transfers');
  const counts = shown.includes('opname');
  const [picked, setPicked] = useState<Section>('stock');
  // A section taken away (a grant changed) falls back to the stock.
  const section: Section =
    ((picked === 'orders' || picked === 'arrivals') && !buys) ||
    (picked === 'transfers' && !moves) ||
    (picked === 'opname' && !counts)
      ? 'stock'
      : picked;
  useToastScope(section);
  const [steps, setSteps] = useState<Readonly<Record<Section, PlaceStep | null>>>({
    stock: null,
    orders: null,
    transfers: null,
    opname: null,
    arrivals: null,
  });
  const guards = useRef<Record<Section, DiscardGuard | null>>({
    stock: null,
    orders: null,
    transfers: null,
    opname: null,
    arrivals: null,
  });
  const registerStockStep = useCallback(
    (step: PlaceStep | null) => setSteps((all) => ({ ...all, stock: step })),
    [],
  );
  const registerOrdersStep = useCallback(
    (step: PlaceStep | null) => setSteps((all) => ({ ...all, orders: step })),
    [],
  );
  const registerTransfersStep = useCallback(
    (step: PlaceStep | null) => setSteps((all) => ({ ...all, transfers: step })),
    [],
  );
  const registerTransfersGuard = useCallback((guard: DiscardGuard | null) => {
    guards.current.transfers = guard;
  }, []);
  const registerOpnameStep = useCallback(
    (step: PlaceStep | null) => setSteps((all) => ({ ...all, opname: step })),
    [],
  );
  const registerArrivalsStep = useCallback(
    (step: PlaceStep | null) => setSteps((all) => ({ ...all, arrivals: step })),
    [],
  );
  const registerOpnameGuard = useCallback((guard: DiscardGuard | null) => {
    guards.current.opname = guard;
  }, []);
  const registerStockGuard = useCallback((guard: DiscardGuard | null) => {
    guards.current.stock = guard;
  }, []);
  const registerOrdersGuard = useCallback((guard: DiscardGuard | null) => {
    guards.current.orders = guard;
  }, []);

  // An ask turns to its section and hands the section what to show.
  const [blankOrder, setBlankOrder] = useState<PlaceOpen<OrderDraft> | null>(null);
  const openedFrom = useRef<Section | null>(null);
  usePlaceOpen(open, (target) => {
    openedFrom.current = open?.within === true ? section : null;
    setPicked(target.section);
    setBlankOrder(null);
  });
  const showStock = useMemo(
    () =>
      open !== null && open.target.section === 'stock'
        ? {
            nonce: open.nonce,
            target: 'part' in open.target ? { part: open.target.part } : open.target.stock,
          }
        : null,
    [open],
  );
  const showOpname = useMemo(
    () =>
      open !== null && open.target.section === 'opname' && open.target.show !== undefined
        ? { nonce: open.nonce, target: open.target.show }
        : null,
    [open],
  );
  const showOrders = useMemo(
    () =>
      open !== null && open.target.section === 'orders'
        ? { nonce: open.nonce, target: open.target.orders }
        : null,
    [open],
  );
  const showOrder = useMemo(
    () =>
      open !== null && open.target.section === 'orders' && open.target.orderId !== undefined
        ? { nonce: open.nonce, target: open.target.orderId }
        : null,
    [open],
  );

  const showSupplier = useMemo(
    () =>
      open !== null && open.target.section === 'orders' && open.target.supplierId !== undefined
        ? { nonce: open.nonce, target: open.target.supplierId }
        : null,
    [open],
  );
  const showReturn = useMemo(
    () =>
      open !== null && open.target.section === 'orders' && open.target.returnId !== undefined
        ? { nonce: open.nonce, target: open.target.returnId }
        : null,
    [open],
  );
  const showClaims = useMemo(
    () =>
      open !== null && open.target.section === 'orders' && open.target.claimsOf !== undefined
        ? { nonce: open.nonce, target: open.target.claimsOf }
        : null,
    [open],
  );
  const showBill = useMemo(
    () =>
      open !== null && open.target.section === 'orders' && open.target.billId !== undefined
        ? { nonce: open.nonce, target: open.target.billId }
        : null,
    [open],
  );
  const showTransfer = useMemo(
    () =>
      open !== null && open.target.section === 'transfers' && open.target.transferId !== undefined
        ? { nonce: open.nonce, target: open.target.transferId }
        : null,
    [open],
  );
  const showRequest = useMemo(
    () =>
      open !== null && open.target.section === 'transfers' && open.target.requestId !== undefined
        ? { nonce: open.nonce, target: open.target.requestId }
        : null,
    [open],
  );
  // "Minta" on a part's Stok di toko lain: Kiriman opens Minta barang filled for that store.
  const [askStock, setAskStock] = useState<PlaceOpen<StockAsk> | null>(null);
  const askFromPart = useCallback((ask: StockAsk) => {
    setPicked('transfers');
    setAskStock((last) => ({ nonce: (last?.nonce ?? 0) + 1, target: ask }));
  }, []);
  // "Pesan semua" on Perlu dipesan: Belanja opens its restock step.
  const [restock, setRestock] = useState<PlaceOpen<true> | null>(null);
  const orderLow = useCallback(() => {
    setPicked('orders');
    setRestock((last) => ({ nonce: (last?.nonce ?? 0) + 1, target: true }));
  }, []);
  const showNewOrder = useMemo(
    () =>
      open !== null && open.target.section === 'orders' && open.target.newOrder !== undefined
        ? { nonce: open.nonce, target: open.target.newOrder }
        : null,
    [open],
  );

  const returnRef = useRef(onReturn);
  returnRef.current = onReturn;
  const leaveArrivals = useCallback(() => {
    setPicked('stock');
    returnRef.current?.();
  }, []);

  const step = steps[section];
  useReturnToOpener(
    open === null ? null : { nonce: open.nonce, page: opensPage(open.target) },
    step,
    () => {
      const from = openedFrom.current;
      openedFrom.current = null;
      if (from === null) onReturn?.();
      else setPicked(from);
    },
  );
  useEffect(() => {
    if (step === null) {
      onRegisterSurfaceNav?.(null);
      return;
    }
    onRegisterSurfaceNav?.({
      handleBack: () => {
        step.back();
        return true;
      },
      requestLeave: (proceed) => {
        const guard = guards.current[section];
        if (guard === null) proceed();
        else guard(proceed);
      },
      listBeside: step.listBeside,
    });
  }, [step, section, onRegisterSurfaceNav]);
  useEffect(() => () => onRegisterSurfaceNav?.(null), [onRegisterSurfaceNav]);

  const options = [
    { value: 'stock' as const, label: ti('inventory.place.stock') },
    ...(buys ? [{ value: 'orders' as const, label: tp('purchasing.list.title') }] : []),
    ...(moves
      ? [
          {
            value: 'transfers' as const,
            label: ti('inventory.transfer.section'),
            ...(requestsAsked > 0 ? { count: requestsAsked } : {}),
          },
        ]
      : []),
    ...(counts ? [{ value: 'opname' as const, label: ti('inventory.opname.section') }] : []),
  ];
  const sections =
    options.length > 1 ? (
      // Drawn by every section, shown by one: built afresh for the one shown, so a scrolling row
      // lays out where it is seen and brings the picked section into sight.
      <View key={section} style={styles.sections}>
        <SegmentedControl<Section>
          options={options}
          value={section}
          onChange={setPicked}
          // Up to three share the width; a fourth would stack them a row each, so they scroll in
          // one row instead.
          layout={options.length > 3 ? 'scroll' : 'sections'}
          bleed={options.length > 3}
          testID="items.sections"
        />
      </View>
    ) : undefined;
  const title = ti('inventory.list.title');
  const place = useMemo(
    () => ({ title, sections, onOpenSyncStatus }),
    [title, sections, onOpenSyncStatus],
  );
  const chrome = useMemo(() => ({ syncChip, avatar }), [syncChip, avatar]);

  return (
    <InventoryRuntimeProvider runtime={inventory}>
      <Shown when={section === 'stock'}>
        <SalesRuntimeProvider runtime={sales}>
          <PartsSurface
            purchasing={buys ? (purchasing ?? null) : null}
            chrome={chrome}
            place={place}
            onRegisterPlaceStep={registerStockStep}
            onRegisterDiscardGuard={registerStockGuard}
            showStock={showStock}
            openRecord={openRecord}
            onAskStock={moves ? askFromPart : undefined}
            onOrderLow={buys && purchasing !== undefined ? orderLow : undefined}
          />
        </SalesRuntimeProvider>
      </Shown>
      {buys && purchasing !== undefined ? (
        <PurchasingRuntimeProvider runtime={purchasing}>
          <Shown when={section === 'orders'}>
            <PurchasingSurface
              chrome={chrome}
              place={place}
              onRegisterPlaceStep={registerOrdersStep}
              onRegisterDiscardGuard={registerOrdersGuard}
              showOrders={showOrders}
              showOrder={showOrder}
              showNewOrder={blankOrder ?? showNewOrder}
              showSupplier={showSupplier}
              showReturn={showReturn}
              showClaims={showClaims}
              showBill={showBill}
              showRestock={restock}
              openRecord={openRecord}
            />
          </Shown>
          {section === 'arrivals' ? (
            <ArrivalsScreen
              chrome={chrome}
              onBack={leaveArrivals}
              onNewOrder={() => {
                setPicked('orders');
                setBlankOrder({ nonce: Date.now(), target: EMPTY_ORDER });
              }}
              onRegisterPlaceStep={registerArrivalsStep}
            />
          ) : null}
        </PurchasingRuntimeProvider>
      ) : null}
      {moves ? (
        <Shown when={section === 'transfers'}>
          <TransfersSurface
            chrome={chrome}
            showTransfer={showTransfer}
            showRequest={showRequest}
            askStock={askStock}
            place={place}
            printer={printer}
            onRegisterPlaceStep={registerTransfersStep}
            onRegisterDiscardGuard={registerTransfersGuard}
          />
        </Shown>
      ) : null}
      {counts ? (
        <Shown when={section === 'opname'}>
          <OpnameSurface
            chrome={chrome}
            place={place}
            printer={printer}
            onRegisterPlaceStep={registerOpnameStep}
            onRegisterDiscardGuard={registerOpnameGuard}
            show={showOpname}
          />
        </Shown>
      ) : null}
    </InventoryRuntimeProvider>
  );
}

const styles = StyleSheet.create({
  sections: { marginBottom: space.md },
});
