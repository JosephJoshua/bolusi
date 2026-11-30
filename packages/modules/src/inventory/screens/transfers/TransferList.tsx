/**
 * TransferList — parts this store sent to another store or was sent: the ones still open (on the
 * way, partly arrived, or needing a check) or all of them. Each row says which store, how much has
 * arrived and its stage.
 */
import { formatDate, t, translateErrorCode } from '@bolusi/i18n';
import {
  AppShell,
  Button,
  Chip,
  color,
  List,
  type ListState,
  SegmentedControl,
  space,
  Text,
  touch,
  type,
} from '@bolusi/ui';
import { memo, useCallback, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import {
  ListFilterStep,
  ListSearchBar,
  type OnFilterStep,
  useFilterStep,
  pickedCount,
  useRowsShown,
} from '../../../screen-kit/screens/list-tools.js';
import type { PlaceHeader, ScreenChrome } from '../../../screen-kit/screens/views.js';
import { useShopSynonyms } from '../../../screen-kit/shop-words.js';
import { tableView, viewRows } from '../../../screen-kit/table-view.js';
import { INVENTORY_PERMISSION } from '../../constants.js';
import { ti } from '../../i18n.js';
import { useInventoryQuery, useInventoryRuntime } from '../../runtime.js';
import {
  TRANSFER_STAGE_CHIP,
  otherStoreId,
  otherStoreText,
  transferProgress,
  transferSearch,
  type StoreChoice,
} from '../../transfers/form.js';
import type { TransferFilter, TransferRow } from '../../transfers/queries.js';
import { useStores } from '../../transfers/stores.js';

export interface TransferListProps {
  readonly chrome: ScreenChrome;
  readonly filter: TransferFilter;
  readonly onFilter: (filter: TransferFilter) => void;
  /** The Barang place's title and the switch to its other sections. */
  readonly place: PlaceHeader;
  readonly onOpen: (transferId: string) => void;
  readonly onSend: () => void;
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
  selectedId = null,
  onFilterStep,
  testID = 'inventory.transfers',
}: TransferListProps): React.JSX.Element {
  const runtime = useInventoryRuntime();
  const canSend = runtime.hasPermission(INVENTORY_PERMISSION.transfer);
  const stores = useStores();
  const synonyms = useShopSynonyms();
  const [reloadNonce, setReloadNonce] = useState(0);
  const [text, setText] = useState('');
  const [picked, setPicked] = useState<Readonly<Record<string, readonly string[]>>>({});
  const { open: filtering, show: showFilter, close: closeFilter } = useFilterStep(onFilterStep);
  const query = useInventoryQuery(
    async (rt) => (await rt.query('listTransfers', { filter })).rows,
    `transfers:${filter}:${String(reloadNonce)}`,
  );
  const { limit, more } = useRowsShown(`${filter}:${text}:${JSON.stringify(picked)}`);
  const all = query.status === 'ready' ? query.data : null;
  const shown = useMemo(() => {
    if (all === null) return null;
    const directions = picked['directions'] ?? [];
    const others = picked['stores'] ?? [];
    return viewRows(
      all,
      tableView(picked, { text, pageSize: limit }),
      {
        ...transferSearch(stores),
        matches: (row) =>
          (directions.length === 0 || directions.includes(row.direction)) &&
          (others.length === 0 || others.includes(otherStoreId(row))),
        value: (row) => row.sentAt,
      },
      synonyms,
    );
  }, [all, picked, text, limit, stores, synonyms]);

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
        ]}
        picked={picked}
        onApply={(next) => {
          setPicked(next);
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
        ]}
        testID={testID}
      />
      <View style={styles.chips}>
        <SegmentedControl<TransferFilter>
          layout="scroll"
          options={[
            { value: 'open', label: ti('inventory.transfer.list.open') },
            { value: 'all', label: ti('inventory.transfer.list.all') },
          ]}
          value={filter}
          onChange={onFilter}
          size="compact"
          testID={`${testID}.filter`}
        />
      </View>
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
  const stage = TRANSFER_STAGE_CHIP[row.stage];
  const stageLabel = ti(`inventory.transfer.stage.${row.stage}`);
  const store = otherStoreText(row, stores);
  const meta = `${row.transferNumber} · ${formatDate(row.sentAt)}`;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={[store, stageLabel, transferProgress(row), meta].join(', ')}
      accessibilityState={{ selected }}
      onPress={() => onOpen(row.id)}
      android_ripple={{ color: color.surfaceAlt }}
      style={({ pressed }) => [
        styles.row,
        { backgroundColor: pressed ? color.surfaceAlt : selected ? color.infoBg : color.surface },
      ]}
    >
      <View style={styles.rowTop}>
        <Text style={styles.name}>{store}</Text>
        <Chip label={stageLabel} icon={stage.icon} tone={stage.tone} />
      </View>
      <Text style={styles.details}>{transferProgress(row)}</Text>
      <Text style={styles.meta}>{meta}</Text>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  chips: { marginTop: space.sm, marginBottom: space.xs },
  row: {
    minHeight: touch.rowMin,
    marginHorizontal: -space.lg,
    paddingVertical: space.md,
    paddingHorizontal: space.lg,
    gap: space.xs,
  },
  // The stage chip sits under the store on every row at every width, as on the transfer itself,
  // so it never jumps between beside and under.
  rowTop: { alignItems: 'flex-start', gap: space.xs },
  name: { ...type.bodyBold, color: color.text },
  details: { ...type.bodySm, color: color.text },
  meta: { ...type.caption, color: color.textMuted },
});
