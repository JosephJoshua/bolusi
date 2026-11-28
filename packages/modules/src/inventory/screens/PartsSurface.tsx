/**
 * PartsSurface — the items list and everything reached from it (an item, adding, editing, counting,
 * the filters, the owner's categories), as local navigation like RepairHome: the Stok section of
 * the Barang place. The list's filter lives here, so it holds across a trip into an item and back.
 * While anything is open it publishes a `PlaceStep`, so back closes the open step first, then the
 * part; on the list it publishes null and the place's tabs show.
 */
import { EmptyState, ListDetail, useListDetailSplit } from '@bolusi/ui';
import { useCallback, useEffect, useRef, useState } from 'react';

import {
  type DiscardGuard,
  type PlaceOpen,
  type PlaceStep,
  useDoneNote,
  usePlaceOpen,
} from '../../screen-kit/index.js';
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
import { useInventoryRuntime } from '../runtime.js';
import { CategoryForm, CategoryList } from './CategoryScreens.js';
import { CountStep } from './CountStep.js';
import { RusakStep } from './RusakStep.js';
import type { RusakMove } from '../item-actions.js';
import { FilterStep } from './FilterStep.js';
import { PartDetail } from './PartDetail.js';
import { PartForm } from './PartForm.js';
import { NO_FILTER, type ListFilter } from '../list-filter.js';
import { PartList } from './PartList.js';

type View =
  | { readonly kind: 'list' }
  | { readonly kind: 'part'; readonly itemId: string }
  | { readonly kind: 'add' }
  | { readonly kind: 'edit'; readonly part: ItemDetailRow }
  | { readonly kind: 'count'; readonly part: ItemRow }
  | { readonly kind: 'rusak'; readonly part: ItemRow; readonly move: RusakMove }
  | { readonly kind: 'filter' }
  | { readonly kind: 'categories' }
  | { readonly kind: 'category'; readonly category?: CategoryRow | undefined };

export interface PartsSurfaceProps {
  readonly chrome: ScreenChrome;
  readonly place: PlaceHeader;
  readonly onRegisterPlaceStep?: ((step: PlaceStep | null) => void) | undefined;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
  /** Another place asks for one stock view (Perlu dicek: stock below zero), from the list. */
  readonly showStock?: PlaceOpen<PartFilter> | null | undefined;
}

export function PartsSurface({
  chrome,
  place,
  onRegisterPlaceStep,
  onRegisterDiscardGuard,
  showStock,
}: PartsSurfaceProps): React.JSX.Element {
  const runtime = useInventoryRuntime();
  const [view, setView] = useState<View>({ kind: 'list' });
  const { note: notice, say: setNotice } = useDoneNote<InventoryKey>((key) => ti(key));
  const [filter, setFilter] = useState<ListFilter>(NO_FILTER);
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
      setFilter({ ...NO_FILTER, stock });
      setView({ kind: 'list' });
    };
    const guard = guardRef.current;
    if (guard === null) show();
    else guard(show);
  });

  // On a wide screen the list stays beside the open part. Changing a part (adding, editing, counting)
  // and the filters and categories are tasks of their own and keep the whole screen, so a tap on
  // the list never throws away a half-done one.
  const beside = view.kind === 'list' || view.kind === 'part';
  const split = useListDetailSplit() && beside;

  useEffect(() => {
    if (view.kind === 'list') {
      onRegisterPlaceStep?.(null);
      return;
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
          leave({ kind: 'list' });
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
          leave({ kind: 'part', itemId: view.part.id });
          return;
      }
    };
    onRegisterPlaceStep?.({ back, listBeside: split });
    return () => onRegisterPlaceStep?.(null);
  }, [view, split, onRegisterPlaceStep]);

  const openPart = (itemId: string, done: InventoryKey | null = null): void => {
    setNotice(done);
    setView({ kind: 'part', itemId });
  };

  // The list's header carries the sync chip and the avatar; the pane beside it keeps neither.
  const paneChrome: ScreenChrome = split ? { syncChip: null, avatar: null } : chrome;
  const openId = view.kind === 'part' ? view.itemId : null;

  const list = (
    <PartList
      chrome={chrome}
      filter={filter}
      onFilter={setFilter}
      onOpenFilters={() => setView({ kind: 'filter' })}
      place={place}
      onOpenPart={(itemId) => {
        if (itemId !== openId) openPart(itemId);
      }}
      onAddPart={() => setView({ kind: 'add' })}
      selectedId={split ? openId : null}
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
            onDone={() => openPart(view.part.id, 'inventory.done.counted')}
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
      case 'add':
        return (
          <PartForm
            chrome={chrome}
            categoryId={filter.categoryId === NO_CATEGORY ? null : filter.categoryId}
            onDone={(itemId) => openPart(itemId, 'inventory.done.added')}
            onCancel={() => setView({ kind: 'list' })}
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
            onDone={(done) => {
              setCategoryNotice(done);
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
