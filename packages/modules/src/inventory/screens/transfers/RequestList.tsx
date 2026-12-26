/**
 * RequestList — Permintaan barang, asked by this store and asked of it: those waiting first, then a
 * week of answered ones. Each row names the other store, how many parts, and where it stands; the
 * asked store sees "Perlu dikirim" as its job.
 */
import { formatDay, joinFactsWhole, t, translateErrorCode } from '@bolusi/i18n';
import { AppShell, Button, List, type ListState } from '@bolusi/ui';
import { memo, useCallback, useMemo, useRef, useState } from 'react';

import {
  ListSearchBar,
  useRowsShown,
  type ListNarrowing,
} from '../../../screen-kit/screens/list-tools.js';
import type { PlaceHeader, ScreenChrome } from '../../../screen-kit/screens/views.js';
import { RecordRow } from '../../../screen-kit/screens/record-row.js';
import { useShopSynonyms } from '../../../screen-kit/shop-words.js';
import { tableView, viewRows, type RowsHow } from '../../../screen-kit/table-view.js';
import { INVENTORY_PERMISSION } from '../../constants.js';
import { ti } from '../../i18n.js';
import { useInventoryRuntime } from '../../runtime.js';
import type { StoreChoice } from '../../transfers/form.js';
import {
  requestChip,
  requestSearch,
  requestSize,
  requestTitle,
  useStockRequests,
} from '../../transfers/request-forms.js';
import type { StockRequestRow } from '../../transfers/requests.js';
import { useStores } from '../../transfers/stores.js';
import { KirimanSegments } from './TransferList.js';
import type { KirimanView } from '../../transfers/form.js';

export interface RequestListProps {
  readonly chrome: ScreenChrome;
  readonly place: PlaceHeader;
  readonly onView: (view: KirimanView) => void;
  readonly onOpen: (requestId: string) => void;
  readonly onAsk: () => void;
  /** The words typed and choices picked, kept while a record opened from here is on screen. */
  readonly narrowing: ListNarrowing;
  /** The request open beside the list on a wide screen. */
  readonly selectedId?: string | null | undefined;
  readonly testID?: string | undefined;
}

/** Waiting ones first (those this store must send before those it waits for), newest first. */
function waitingFirst(a: StockRequestRow, b: StockRequestRow): number {
  const rank = (row: StockRequestRow) =>
    row.closedAs !== null ? 2 : row.direction === 'in' ? 0 : 1;
  return rank(a) - rank(b) || b.createdAt - a.createdAt;
}

export function RequestList({
  chrome,
  place,
  onView,
  onOpen,
  onAsk,
  narrowing,
  selectedId = null,
  testID = 'inventory.requests',
}: RequestListProps): React.JSX.Element {
  const runtime = useInventoryRuntime();
  const canAsk = runtime.hasPermission(INVENTORY_PERMISSION.transfer);
  const stores = useStores();
  const synonyms = useShopSynonyms();
  const [reloadNonce, setReloadNonce] = useState(0);
  const { text, setText } = narrowing;
  const query = useStockRequests(reloadNonce);
  const { limit, more } = useRowsShown(text);
  const all = useMemo(
    () => (query.status === 'ready' ? [...query.data].sort(waitingFirst) : null),
    [query],
  );
  const how = useMemo(
    (): RowsHow<StockRequestRow, Record<string, never>> => ({
      ...requestSearch(stores),
      matches: () => true,
      value: (row) => row.createdAt,
    }),
    [stores],
  );
  const shown = useMemo(
    () =>
      all === null ? null : viewRows(all, tableView({}, { text, pageSize: limit }), how, synonyms),
    [all, text, limit, how, synonyms],
  );

  const listState = useMemo((): ListState<StockRequestRow> => {
    switch (query.status) {
      case 'loading':
        return { kind: 'loading' };
      case 'unauthorized':
        return {
          kind: 'unauthorized',
          unauthorized: {
            title: t('core.errors.PERMISSION_DENIED'),
            hint: t('core.unauthorized.askOwner'),
            backLabel: t('sync.status.screenTitle'),
            onBack: place.onOpenSyncStatus,
          },
        };
      case 'error':
        return {
          kind: 'error',
          error: {
            title: translateErrorCode(query.code),
            errorCode: query.code,
            detailsLabel: t('core.status.supportDetails'),
            retryLabel: t('core.action.retry'),
            onRetry: () => setReloadNonce((n) => n + 1),
          },
        };
      case 'ready':
        if (query.data.length === 0)
          return { kind: 'empty', empty: { title: ti('inventory.request.emptyList') } };
        if (shown !== null && shown.rows.length === 0)
          return { kind: 'empty', empty: { title: t('core.status.noMatches') } };
        return { kind: 'ready', items: shown?.rows ?? [] };
    }
  }, [query, shown, place.onOpenSyncStatus]);

  const openRef = useRef(onOpen);
  openRef.current = onOpen;
  const open = useCallback((id: string) => openRef.current(id), []);
  const renderRow = useCallback(
    (row: StockRequestRow) => (
      <RequestListRow
        row={row}
        stores={stores}
        selected={row.id === selectedId}
        onOpen={open}
        testID={`${testID}.row.${row.id}`}
      />
    ),
    [open, selectedId, stores, testID],
  );

  return (
    <AppShell
      title={place.title}
      syncChip={chrome.syncChip}
      avatar={chrome.avatar}
      bottomAction={
        canAsk ? (
          <Button
            label={ti('inventory.request.new')}
            variant={selectedId === null ? 'primary' : 'secondary'}
            onPress={onAsk}
            testID={`${testID}.new`}
          />
        ) : undefined
      }
      testID={testID}
    >
      {place.sections}
      <ListSearchBar
        value={text}
        onChangeText={setText}
        placeholder={ti('inventory.request.searchShort')}
        clearLabel={t('core.action.clearSearch')}
        actions={[]}
        download={null}
        narrowed={text.trim() !== ''}
        testID={testID}
      />
      <KirimanSegments value="requests" onChange={onView} testID={`${testID}.filter`} />
      <List
        state={listState}
        keyExtractor={(row) => row.id}
        onEndReached={shown !== null && shown.total > shown.rows.length ? more : undefined}
        renderRow={renderRow}
        edgeToEdge
        testID={`${testID}.list`}
      />
    </AppShell>
  );
}

const RequestListRow = memo(function RequestListRow({
  row,
  stores,
  selected,
  onOpen,
  testID,
}: {
  readonly row: StockRequestRow;
  readonly stores: readonly StoreChoice[];
  readonly selected: boolean;
  readonly onOpen: (requestId: string) => void;
  readonly testID: string;
}): React.JSX.Element {
  const chip = requestChip(row);
  return (
    <RecordRow
      title={requestTitle(row, stores)}
      chip={chip}
      details={null}
      // What it holds and when, on one muted line, so a row is the store, its state and this.
      meta={joinFactsWhole([requestSize(row), formatDay(row.createdAt)])}
      selected={selected}
      onPress={() => onOpen(row.id)}
      testID={testID}
    />
  );
});
