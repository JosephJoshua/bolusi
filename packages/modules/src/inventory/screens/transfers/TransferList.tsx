/**
 * TransferList — parts this store sent to another store or was sent: the ones still open (on the
 * way, partly arrived, or needing a check) or all of them. Each row says which store, how much has
 * arrived and its stage.
 */
import { formatDay, t, translateErrorCode } from '@bolusi/i18n';
import { storeDayBounds } from '@bolusi/schemas';
import { AppShell, Button, List, type ListState, SegmentedControl, space } from '@bolusi/ui';
import { memo, useCallback, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  dayFilterGroup,
  ListFilterStep,
  ListSearchBar,
  type ListNarrowing,
  type OnFilterStep,
  useFilterStep,
  pickedCount,
  useRowsShown,
} from '../../../screen-kit/screens/list-tools.js';
import type { PlaceHeader, ScreenChrome } from '../../../screen-kit/screens/views.js';
import { RecordRow } from '../../../screen-kit/screens/record-row.js';
import { useShopSynonyms } from '../../../screen-kit/shop-words.js';
import { pickedDayBounds, widestPreset } from '../../../screen-kit/days.js';
import { everyRow, tableView, viewRows, type RowsHow } from '../../../screen-kit/table-view.js';
import { listDownload, type ListDownload } from '../../../screen-kit/sheet.js';
import { transferSheet } from '../../sheets.js';
import { INVENTORY_PERMISSION, transferStagesOf } from '../../constants.js';
import { ti } from '../../i18n.js';
import { useInventoryQuery, useInventoryRuntime } from '../../runtime.js';
import { useRequestsAsked } from '../../transfers/request-forms.js';
import {
  otherStoreId,
  otherStoreText,
  transferSearch,
  transferSize,
  type KirimanView,
  type StoreChoice,
} from '../../transfers/form.js';
import type { TransferFilter, TransferRow } from '../../transfers/queries.js';
import { useStores } from '../../transfers/stores.js';
import { transferChip } from '../../transfers/tracking-view.js';

export interface TransferListProps {
  readonly chrome: ScreenChrome;
  readonly filter: TransferFilter;
  readonly onFilter: (filter: KirimanView) => void;
  /** The words typed and choices picked, kept while a record opened from here is on screen. */
  readonly narrowing: ListNarrowing;
  /** The Barang place's title and the switch to its other sections. */
  readonly place: PlaceHeader;
  readonly onOpen: (transferId: string) => void;
  readonly onSend: () => void;
  /** Opens a Gudang's markup per category; absent where nobody here sets harga kirim. */
  readonly onMarkups?: (() => void) | undefined;
  /** The transfer open beside the list on a wide screen: its row is marked, "Kirim" steps back. */
  readonly selectedId?: string | null | undefined;
  /** Told while the filter step is open, so back closes it and the place hides its tabs. */
  readonly onFilterStep?: OnFilterStep | undefined;
  readonly testID?: string | undefined;
}

export function TransferList({
  chrome,
  filter,
  onFilter,
  place,
  onOpen,
  onSend,
  onMarkups,
  selectedId = null,
  onFilterStep,
  narrowing,
  testID = 'inventory.transfers',
}: TransferListProps): React.JSX.Element {
  const runtime = useInventoryRuntime();
  // The store day, so the rows are narrowed again only when the day turns.
  const now = storeDayBounds(runtime.now?.() ?? Date.now()).start;
  const canSend = runtime.hasPermission(INVENTORY_PERMISSION.transfer);
  const stores = useStores();
  const synonyms = useShopSynonyms();
  const [reloadNonce, setReloadNonce] = useState(0);
  const { text, setText, picked, setPicked } = narrowing;
  const { open: filtering, show: showFilter, close: closeFilter } = useFilterStep(onFilterStep);
  const query = useInventoryQuery(
    async (rt) => (await rt.query('listTransfers', { filter })).rows,
    `transfers:${filter}:${String(reloadNonce)}`,
  );
  const { limit, more } = useRowsShown(`${filter}:${text}:${JSON.stringify(picked)}`);
  const all = query.status === 'ready' ? query.data : null;
  const how = useMemo((): RowsHow<TransferRow, typeof picked> => {
    const directions = picked['directions'] ?? [];
    const others = picked['stores'] ?? [];
    const stages = picked['stages'] ?? [];
    const { from, before } = pickedDayBounds(picked['sent'], now);
    return {
      ...transferSearch(stores),
      matches: (row) =>
        (directions.length === 0 || directions.includes(row.direction)) &&
        (others.length === 0 || others.includes(otherStoreId(row))) &&
        (stages.length === 0 || stages.includes(row.stage)) &&
        (from === undefined || row.sentAt >= from) &&
        (before === undefined || row.sentAt < before),
      value: (row) => row.sentAt,
    };
  }, [picked, stores, now]);
  const shown = useMemo(
    () =>
      all === null
        ? null
        : viewRows(all, tableView(picked, { text, pageSize: limit }), how, synonyms),
    [all, picked, text, limit, how, synonyms],
  );
  // "Unduh Excel": every transfer the search and filters let through.
  const download: ListDownload | null =
    all === null
      ? null
      : listDownload(
          transferSheet(
            `${place.title} · ${ti(filter === 'open' ? 'inventory.transfer.list.open' : 'inventory.transfer.list.all')}`,
            stores,
          ),
          () =>
            Promise.resolve(
              viewRows(all, everyRow(tableView(picked, { text })), how, synonyms).rows,
            ),
        );

  const listState = useMemo((): ListState<TransferRow> => {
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
        if (query.data.length > 0 && shown !== null && shown.rows.length === 0)
          return { kind: 'empty', empty: { title: t('core.status.noMatches') } };
        return query.data.length === 0
          ? {
              kind: 'empty',
              empty: {
                title: ti(
                  filter === 'open'
                    ? 'inventory.transfer.list.emptyOpen'
                    : 'inventory.transfer.list.emptyAll',
                ),
              },
            }
          : { kind: 'ready', items: shown?.rows ?? query.data };
    }
  }, [query, shown, filter, place.onOpenSyncStatus]);

  const openRef = useRef(onOpen);
  openRef.current = onOpen;
  const open = useCallback((id: string) => openRef.current(id), []);
  const renderRow = useCallback(
    (row: TransferRow) => (
      <TransferListRow
        row={row}
        stores={stores}
        selected={row.id === selectedId}
        onOpen={open}
        testID={`${testID}.row.${row.id}`}
      />
    ),
    [open, selectedId, stores, testID],
  );

  if (filtering) {
    // Only the directions and stores the list holds, so no choice finds nothing.
    const rows = all ?? [];
    const directions = (['out', 'in'] as const).filter((direction) =>
      rows.some((row) => row.direction === direction),
    );
    const others = stores.filter((store) => rows.some((row) => otherStoreId(row) === store.id));
    return (
      <ListFilterStep
        chrome={chrome}
        groups={[
          {
            key: 'directions',
            label: ti('inventory.transfer.desk.filter.direction'),
            options: directions.map((direction) => ({
              value: direction,
              label: ti(`inventory.transfer.desk.filter.${direction}`),
            })),
          },
          {
            key: 'stores',
            label: ti('inventory.transfer.desk.filter.store'),
            options: others.map((store) => ({ value: store.id, label: store.name })),
          },
          {
            key: 'stages',
            label: ti('inventory.transfer.desk.filter.stage'),
            options: transferStagesOf(filter).map((stage) => ({
              value: stage,
              label: ti(`inventory.transfer.stage.${stage}`),
            })),
          },
          dayFilterGroup('sent', ti('inventory.transfer.desk.filter.sent')),
        ]}
        picked={picked}
        onApply={(next) => {
          const sent = widestPreset(next['sent'] ?? []);
          setPicked({ ...next, sent: sent === null ? [] : [sent] });
          closeFilter();
        }}
        onCancel={() => closeFilter()}
        testID={`${testID}.filterStep`}
      />
    );
  }

  return (
    <AppShell
      title={place.title}
      syncChip={chrome.syncChip}
      avatar={chrome.avatar}
      bottomAction={
        canSend ? (
          <Button
            label={ti('inventory.transfer.list.new')}
            variant={selectedId === null ? 'primary' : 'secondary'}
            onPress={onSend}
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
        placeholder={ti('inventory.transfer.list.searchShort')}
        clearLabel={t('core.action.clearSearch')}
        actions={[
          {
            icon: 'filter',
            label: t('core.list.filter'),
            onPress: () => showFilter(),
            badge: pickedCount(picked),
            testID: `${testID}.filterOpen`,
          },
          ...(onMarkups === undefined
            ? []
            : [
                {
                  icon: 'markup' as const,
                  label: ti('inventory.markup.title'),
                  onPress: onMarkups,
                  testID: `${testID}.markups`,
                },
              ]),
        ]}
        download={download}
        narrowed={text.trim() !== '' || pickedCount(picked) > 0}
        testID={testID}
      />
      <KirimanSegments
        value={filter}
        onChange={(next) => {
          // A stage the other list cannot hold is dropped, so no hidden filter empties it.
          setPicked({ ...picked, stages: [] });
          onFilter(next);
        }}
        testID={`${testID}.filter`}
      />
      <List
        key={filter}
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

/** The Kiriman section's switch between its lists, the same above transfers and requests. */
export function KirimanSegments({
  value,
  onChange,
  testID,
}: {
  readonly value: KirimanView;
  readonly onChange: (value: KirimanView) => void;
  readonly testID: string;
}): React.JSX.Element {
  const asked = useRequestsAsked(useInventoryRuntime());
  return (
    <View style={styles.chips}>
      <SegmentedControl<KirimanView>
        layout="scroll"
        options={[
          { value: 'open', label: ti('inventory.transfer.list.open') },
          { value: 'all', label: ti('inventory.transfer.list.all') },
          {
            value: 'requests',
            label: ti('inventory.request.section'),
            ...(asked > 0 ? { count: asked } : {}),
          },
        ]}
        value={value}
        onChange={onChange}
        size="compact"
        testID={testID}
      />
    </View>
  );
}

interface TransferListRowProps {
  readonly row: TransferRow;
  readonly stores: readonly StoreChoice[];
  readonly selected: boolean;
  readonly onOpen: (transferId: string) => void;
  readonly testID: string;
}

const TransferListRow = memo(function TransferListRow({
  row,
  stores,
  selected,
  onOpen,
  testID,
}: TransferListRowProps): React.JSX.Element {
  const runtime = useInventoryRuntime();
  const chip = transferChip(row, runtime.now?.() ?? Date.now());
  const store = otherStoreText(row, stores);
  const meta = `${row.transferNumber} · ${formatDay(row.sentAt, runtime.now?.() ?? Date.now())}`;
  return (
    <RecordRow
      title={store}
      chip={{ label: chip.label, icon: chip.icon, tone: chip.tone }}
      details={transferSize(row)}
      progress={{
        done: row.arrivedQty,
        total: row.sentQty,
        unit: ti('inventory.transfer.list.progressUnit'),
        label: ti('inventory.transfer.list.progress', {
          arrived: row.arrivedQty,
          sent: row.sentQty,
        }),
      }}
      meta={meta}
      selected={selected}
      onPress={() => onOpen(row.id)}
      testID={testID}
    />
  );
});

const styles = StyleSheet.create({
  chips: { marginTop: space.sm, marginBottom: space.xs },
});
