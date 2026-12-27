/**
 * PartsSurface — the items list and everything reached from it (an item, adding, editing, counting,
 * the filters, the owner's categories), as local navigation like RepairHome: the Stok section of
 * the Barang place. The list's filter lives here, so it holds across a trip into an item and back.
 * While anything is open it publishes a `PlaceStep`, so back closes the open step first, then the
 * part; on the list it publishes null and the place's tabs show.
 */
import type { StockAsk } from '../elsewhere-view.js';
import type { RecordOpener } from '../../screen-kit/record-opener.js';
import { EmptyState, ListDetail, useListDetailSplit } from '@bolusi/ui';
import { useCallback, useEffect, useRef, useState } from 'react';

import { leaveStep } from '../../screen-kit/screens/leave-step.js';
import { useListNarrowing } from '../../screen-kit/screens/list-tools.js';
import {
  type BulkRefusal,
  type BulkRow,
  type DiscardGuard,
  type PlaceOpen,
  type PlaceStep,
  useDoneNote,
  usePlaceOpen,
  useTicked,
  useToastScope,
} from '../../screen-kit/index.js';
import { useItemsBulk } from '../item-bulk.js';
import { useLabelsHere } from '../label-form.js';
import { LabelStep } from './LabelStep.js';
import { MoveItemsStep } from './MoveItemsStep.js';
import type { PlaceHeader, ScreenChrome } from '../../screen-kit/screens/views.js';
import { INVENTORY_PERMISSION } from '../constants.js';
import { ti, type InventoryKey } from '../i18n.js';
import {
  NO_CATEGORY,
  type CategoryRow,
  type ItemDetailRow,
  type ItemRow,
  type PartFilter,
} from '../queries.js';
import { usePriceSheetList, type PricedItem } from '../price-sheet.js';
import { PriceSheetStep } from './PriceSheetStep.js';
import { useInventoryRuntime } from '../runtime.js';
import { CategoryForm, CategoryList } from './CategoryScreens.js';
import { CountStep } from './CountStep.js';
import { OpeningCostStep } from './OpeningCostStep.js';
import { RusakStep } from './RusakStep.js';
import { WithPurchasing, type PurchasingRuntime } from '../../purchasing/runtime.js';
import { ofOption, type PriceEdit } from '../../sales/item-prices.js';
import { PriceStep } from '../../sales/screens/ItemPrices.js';
import type { RusakMove } from '../item-actions.js';
import { FilterStep } from './FilterStep.js';
import { canImportOlsera } from '../olsera-import.js';
import { OlseraImportStep } from './OlseraImport.js';
import { PartDetail } from './PartDetail.js';
import { PartForm } from './PartForm.js';
import { optionValue, productName } from '../product-options.js';
import { NO_FILTER, type ListFilter } from '../list-filter.js';
import { PartList, type ItemTicks } from './PartList.js';

type View =
  | { readonly kind: 'list' }
  | { readonly kind: 'part'; readonly itemId: string }
  | { readonly kind: 'add' }
  | { readonly kind: 'addOption'; readonly part: ItemDetailRow }
  | { readonly kind: 'edit'; readonly part: ItemDetailRow }
  | { readonly kind: 'count'; readonly part: ItemRow }
  | { readonly kind: 'rusak'; readonly part: ItemRow; readonly move: RusakMove }
  | { readonly kind: 'opening'; readonly part: ItemDetailRow; readonly saved: number | null }
  | {
      readonly kind: 'prices';
      readonly part: ItemDetailRow;
      readonly list: PriceEdit;
      readonly cost: number | null;
    }
  | { readonly kind: 'filter' }
  | { readonly kind: 'categories' }
  | { readonly kind: 'category'; readonly category?: CategoryRow | undefined }
  /** Many items' sell prices at once: the ticked ones, or those with none yet. */
  | {
      readonly kind: 'priceSheet';
      readonly items: readonly PricedItem[];
      readonly more: boolean;
    }
  /** The items ticked on the list, going to one category together. */
  | { readonly kind: 'move' }
  /** Cetak label, from the ticked items (`partId` null) or from one part's page. */
  | {
      readonly kind: 'labels';
      readonly start: readonly BulkRow[];
      readonly partId: string | null;
      /** Finding one more part for the sheet; the labels chosen so far wait behind it. */
      readonly picking: boolean;
    }
  /** A product list exported from Olsera, brought in at once (reached from adding an item). */
  | { readonly kind: 'olsera' };

/** What another place may open in Stok: one view of the list, or one part's page. */
export type StockShow = PartFilter | { readonly part: string };

export interface PartsSurfaceProps {
  /** Belanja beside Barang: null for whoever has none here, so no mount forgets it. */
  readonly purchasing: PurchasingRuntime | null;
  readonly chrome: ScreenChrome;
  readonly place: PlaceHeader;
  readonly onRegisterPlaceStep?: ((step: PlaceStep | null) => void) | undefined;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
  /**
   * Another place asks for one stock view (Perlu dicek: stock below zero), from the list, or one
   * part's page (Beranda: a part whose buy price Laba rugi waits on).
   */
  readonly showStock?: PlaceOpen<StockShow> | null | undefined;
  /** Opens the servisan or sale a stock movement was for, in its own place. */
  readonly openRecord?: RecordOpener | undefined;
  /** Opens Minta barang asking another store for a part (Stok di toko lain). */
  readonly onAskStock?: ((ask: StockAsk) => void) | undefined;
  /** "Pesan semua" on Perlu dipesan: Belanja's restock step; absent for whoever may not buy. */
  readonly onOrderLow?: (() => void) | undefined;
}

/** The part a view is about, which its toasts stay with. */
function shownPart(view: View): string | null {
  switch (view.kind) {
    case 'part':
      return view.itemId;
    case 'labels':
      return view.partId;
    case 'edit':
    case 'count':
    case 'rusak':
    case 'opening':
    case 'prices':
      return view.part.id;
    default:
      return null;
  }
}

/** Where Cetak label goes back to: the part it was opened on, else the list. */
function labelsFrom(partId: string | null): View {
  return partId === null ? { kind: 'list' } : { kind: 'part', itemId: partId };
}

export function PartsSurface({ purchasing, ...props }: PartsSurfaceProps): React.JSX.Element {
  return (
    <WithPurchasing runtime={purchasing}>
      <PartsViews {...props} />
    </WithPurchasing>
  );
}

function PartsViews({
  chrome,
  place,
  onRegisterPlaceStep,
  onRegisterDiscardGuard,
  showStock,
  openRecord,
  onAskStock,
  onOrderLow,
}: Omit<PartsSurfaceProps, 'purchasing'>): React.JSX.Element {
  const runtime = useInventoryRuntime();
  const [view, setView] = useState<View>({ kind: 'list' });
  useToastScope(shownPart(view));
  const { note: notice, say: setNotice } = useDoneNote<InventoryKey>((key) => ti(key));
  const [filter, setFilter] = useState<ListFilter>(NO_FILTER);
  const narrowing = useListNarrowing();
  const labels = useLabelsHere();
  const priceList = usePriceSheetList();
  const pricesShown = useRef(new Set<string>()).current;
  const { say: sayLabels } = useDoneNote();
  const { note: categoryNotice, say: setCategoryNotice } = useDoneNote();
  const guardRef = useRef<DiscardGuard | null>(null);
  const registerGuard = useCallback(
    (guard: DiscardGuard | null): void => {
      guardRef.current = guard;
      onRegisterDiscardGuard?.(guard);
    },
    [onRegisterDiscardGuard],
  );

  // Asked for one view: the list, narrowed to it alone, after anything half-typed is answered for.
  usePlaceOpen(showStock, (stock) => {
    const show = (): void => {
      if (typeof stock === 'object') {
        setView({ kind: 'part', itemId: stock.part });
        return;
      }
      setFilter({ ...NO_FILTER, stock });
      setView({ kind: 'list' });
    };
    const guard = guardRef.current;
    if (guard === null) show();
    else guard(show);
  });

  // Items ticked on the list, kept here so they outlive the step that acts on them, with what that
  // step could not change. `acting` is what the move step acts on.
  const ticked = useTicked();
  const [refused, setRefused] = useState<readonly BulkRefusal[]>([]);
  const [acting, setActing] = useState<readonly BulkRow[]>([]);
  const many = useItemsBulk((outcome) => {
    // What the server refused stays ticked, said on the list, to look at or try again.
    ticked.set(new Set(outcome.refused.map((row) => row.id)));
    setRefused(outcome.refused);
    setView({ kind: 'list' });
  });
  const ticks: ItemTicks = {
    ticked: ticked.ids,
    onTickedChange: ticked.set,
    refused,
    onClearRefused: () => setRefused([]),
    busy: many.bulk.busy,
    onMove: (items) => {
      setActing(items);
      setView({ kind: 'move' });
    },
    onArchive: (items, archived) => many.setArchived(items, archived),
    onNeverOrdered: (items, never) => many.setNeverOrdered(items, never),
    onLabels:
      labels === null
        ? undefined
        : (items) => setView({ kind: 'labels', start: items, partId: null, picking: false }),
  };
  const anyTicked = ticked.ids.size > 0;
  const clearTicks = ticked.clear;

  // On a wide screen the list stays beside the open part. Changing a part (adding, editing, counting)
  // and the filters and categories are tasks of their own and keep the whole screen, so a tap on
  // the list never throws away a half-done one.
  const beside = view.kind === 'list' || view.kind === 'part';
  const split = useListDetailSplit() && beside;

  useEffect(() => {
    if (view.kind === 'list') {
      // Back while items are ticked clears the ticks first; the place's tabs stay.
      if (!anyTicked) {
        onRegisterPlaceStep?.(null);
        return;
      }
      onRegisterPlaceStep?.({ back: clearTicks, listBeside: true });
      return () => onRegisterPlaceStep?.(null);
    }
    const leave = (to: View): void => {
      const guard = guardRef.current;
      if (guard === null) setView(to);
      else guard(() => setView(to));
    };
    const back = (): void => {
      switch (view.kind) {
        case 'part':
        case 'add':
        case 'filter':
        case 'move':
        case 'olsera':
        case 'priceSheet':
          leave({ kind: 'list' });
          return;
        case 'labels':
          if (view.picking) setView({ ...view, picking: false });
          else leave(labelsFrom(view.partId));
          return;
        case 'categories':
          // Category setup is reached from the filters.
          leave({ kind: 'filter' });
          return;
        case 'category':
          leave({ kind: 'categories' });
          return;
        case 'edit':
        case 'count':
        case 'rusak':
        case 'opening':
        case 'prices':
        case 'addOption':
          leave({ kind: 'part', itemId: view.part.id });
          return;
      }
    };
    onRegisterPlaceStep?.({ back, listBeside: split });
    return () => onRegisterPlaceStep?.(null);
  }, [view, split, anyTicked, clearTicks, onRegisterPlaceStep]);

  const openPart = (itemId: string, done: InventoryKey | null = null): void => {
    setNotice(done);
    setView({ kind: 'part', itemId });
  };

  // The list's header carries the sync chip and the avatar; the pane beside it keeps neither.
  const paneChrome: ScreenChrome = split ? { syncChip: null, avatar: null } : chrome;
  const openId = view.kind === 'part' ? view.itemId : null;

  const importOlsera =
    canImportOlsera(runtime) && runtime.pickSpreadsheet !== undefined
      ? () => setView({ kind: 'olsera' })
      : undefined;
  const list = (
    <PartList
      narrowing={narrowing}
      chrome={chrome}
      filter={filter}
      onOpenFilters={() => setView({ kind: 'filter' })}
      place={place}
      onOpenPart={(itemId) => {
        // A form in the open part asks before another part replaces it.
        if (itemId !== openId) leaveStep(() => openPart(itemId));
      }}
      onAddPart={() => setView({ kind: 'add' })}
      onImportOlsera={importOlsera}
      onOrderLow={onOrderLow}
      onPrices={
        priceList === null
          ? undefined
          : (items, more) => setView({ kind: 'priceSheet', items, more })
      }
      pricesShown={pricesShown}
      selectedId={split ? openId : null}
      ticks={ticks}
    />
  );

  const detail =
    view.kind === 'part' ? (
      <PartDetail
        key={view.itemId}
        itemId={view.itemId}
        chrome={paneChrome}
        hideBack={split}
        onBack={() => setView({ kind: 'list' })}
        onEdit={(part) => setView({ kind: 'edit', part })}
        onCount={(part) => setView({ kind: 'count', part })}
        onRusak={(part, move) => setView({ kind: 'rusak', part, move })}
        onSetOpening={(part, saved) => setView({ kind: 'opening', part, saved })}
        onEditPrices={(part, list, cost) => setView({ kind: 'prices', part, list, cost })}
        onOpenPart={(itemId) => openPart(itemId)}
        onAddOption={(part) => setView({ kind: 'addOption', part })}
        openRecord={openRecord}
        onAskStock={onAskStock}
        onLabels={
          labels === null
            ? undefined
            : (part) =>
                setView({
                  kind: 'labels',
                  start: [{ id: part.id, name: part.name }],
                  partId: part.id,
                  picking: false,
                })
        }
        notice={notice}
        onClearNotice={() => setNotice(null)}
      />
    ) : split ? (
      <EmptyState title={ti('inventory.list.pickPart')} testID="inventory.noPartOpen" />
    ) : null;

  return (
    <ListDetail
      split={split}
      list={split || view.kind === 'list' ? list : null}
      detail={detail}
      testID="inventory.split"
    >
      {beside ? null : fullScreen()}
    </ListDetail>
  );

  /** The tasks that keep the whole screen. */
  function fullScreen(): React.JSX.Element | null {
    switch (view.kind) {
      case 'list':
      case 'part':
        return null;
      case 'move':
        return (
          <MoveItemsStep
            chrome={chrome}
            many={many}
            items={acting}
            onCancel={() => {
              many.cancelMove();
              setView({ kind: 'list' });
            }}
          />
        );
      case 'priceSheet':
        return priceList === null ? null : (
          <PriceSheetStep
            chrome={chrome}
            items={view.items}
            more={view.more}
            list={priceList}
            onDone={() => {
              for (const item of view.items) pricesShown.add(item.id);
              clearTicks();
              setView({ kind: 'list' });
            }}
            onCancel={() => setView({ kind: 'list' })}
            onRegisterDiscardGuard={registerGuard}
          />
        );
      case 'labels':
        return labels === null ? null : (
          <LabelStep
            chrome={chrome}
            printer={labels}
            start={view.start}
            picking={view.picking}
            onPicking={(picking) => setView({ ...view, picking })}
            onDone={(message) => {
              if (view.partId === null) clearTicks();
              setView(labelsFrom(view.partId));
              sayLabels(message);
            }}
            onCancel={() => setView(labelsFrom(view.partId))}
            onRegisterDiscardGuard={registerGuard}
          />
        );
      case 'edit':
        return (
          <PartForm
            chrome={chrome}
            part={view.part}
            onDone={(itemId) => openPart(itemId, 'inventory.done.saved')}
            onCancel={() => openPart(view.part.id)}
            onRegisterDiscardGuard={registerGuard}
          />
        );
      case 'count':
        return (
          <CountStep
            chrome={chrome}
            part={view.part}
            onDone={(matched) =>
              openPart(
                view.part.id,
                matched ? 'inventory.done.countedSame' : 'inventory.done.counted',
              )
            }
            onCancel={() => openPart(view.part.id)}
            onRegisterDiscardGuard={registerGuard}
          />
        );
      case 'prices':
        return (
          <PriceStep
            chrome={chrome}
            // An option's own price is the option's; the rest are its product's, shared by all.
            itemId={ofOption(view.list) ? view.part.id : (view.part.productId ?? view.part.id)}
            itemName={productName(view.part)}
            optionName={ofOption(view.list) ? (optionValue(view.part) ?? undefined) : undefined}
            forProduct={!ofOption(view.list) && view.part.productId !== null}
            list={view.list}
            cost={view.cost}
            onDone={(saved) =>
              openPart(view.part.id, saved === null ? null : 'inventory.done.pricesSaved')
            }
            onCancel={() => openPart(view.part.id)}
            onRegisterDiscardGuard={registerGuard}
          />
        );
      case 'rusak':
        return (
          <RusakStep
            chrome={chrome}
            part={view.part}
            move={view.move}
            onDone={() => openPart(view.part.id, `inventory.rusak.${view.move}.done`)}
            onCancel={() => openPart(view.part.id)}
            onRegisterDiscardGuard={registerGuard}
          />
        );
      case 'opening':
        return (
          <OpeningCostStep
            chrome={chrome}
            part={view.part}
            saved={view.saved}
            onDone={() => openPart(view.part.id, 'inventory.opening.done')}
            onCancel={() => openPart(view.part.id)}
            onRegisterDiscardGuard={registerGuard}
          />
        );
      case 'add':
        return (
          <PartForm
            chrome={chrome}
            categoryId={filter.categoryId === NO_CATEGORY ? null : filter.categoryId}
            onDone={(itemId) => openPart(itemId, 'inventory.done.added')}
            onCancel={() => setView({ kind: 'list' })}
            onRegisterDiscardGuard={registerGuard}
            onImportOlsera={importOlsera}
          />
        );
      case 'olsera':
        return <OlseraImportStep chrome={chrome} onBack={() => setView({ kind: 'list' })} />;
      case 'addOption':
        return (
          <PartForm
            chrome={chrome}
            optionOf={view.part}
            onDone={(itemId) => openPart(itemId, 'inventory.done.added')}
            onCancel={() => openPart(view.part.id)}
            onRegisterDiscardGuard={registerGuard}
          />
        );
      case 'filter':
        return (
          <FilterStep
            chrome={chrome}
            filter={filter}
            onApply={(next) => {
              setFilter(next);
              setView({ kind: 'list' });
            }}
            onCancel={() => setView({ kind: 'list' })}
            onManageCategories={
              runtime.hasPermission(INVENTORY_PERMISSION.manageCategories)
                ? () => {
                    setCategoryNotice(null);
                    setView({ kind: 'categories' });
                  }
                : undefined
            }
          />
        );
      case 'categories':
        return (
          <CategoryList
            chrome={chrome}
            onBack={() => setView({ kind: 'filter' })}
            onOpen={(category) => setView({ kind: 'category', category })}
            onAdd={() => setView({ kind: 'category' })}
            notice={categoryNotice}
            onClearNotice={() => setCategoryNotice(null)}
          />
        );
      case 'category':
        return (
          <CategoryForm
            chrome={chrome}
            category={view.category}
            onDone={(done, undo) => {
              setCategoryNotice(done, undo);
              // Its fields may have changed, or it left the list: a filter on it starts over.
              if (view.category !== undefined && filter.categoryId === view.category.id) {
                setFilter(NO_FILTER);
              }
              setView({ kind: 'categories' });
            }}
            onCancel={() => setView({ kind: 'categories' })}
            onRegisterDiscardGuard={registerGuard}
          />
        );
    }
  }
}
