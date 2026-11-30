/**
 * TransferList — parts this store sent to another store or was sent: the ones still open (on the
 * way, partly arrived, or needing a check) or all of them. Each row says which store, how much has
 * arrived and its stage.
 */
import { formatDate, t, translateErrorCode } from '@bolusi/i18n';
import { AppShell, Button, List, type ListState, SegmentedControl, space } from '@bolusi/ui';
import { memo, useCallback, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import type { PlaceHeader, ScreenChrome } from '../../../screen-kit/screens/views.js';
import { RecordRow } from '../../../screen-kit/screens/record-row.js';
import { INVENTORY_PERMISSION } from '../../constants.js';
import { ti } from '../../i18n.js';
import { useInventoryQuery, useInventoryRuntime } from '../../runtime.js';
import { TRANSFER_STAGE_CHIP, otherStoreText, type StoreChoice } from '../../transfers/form.js';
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
  testID = 'inventory.transfers',
}: TransferListProps): React.JSX.Element {
  const runtime = useInventoryRuntime();
  const canSend = runtime.hasPermission(INVENTORY_PERMISSION.transfer);
  const stores = useStores();
  const [reloadNonce, setReloadNonce] = useState(0);
  const query = useInventoryQuery(
    async (rt) => (await rt.query('listTransfers', { filter })).rows,
    `transfers:${filter}:${String(reloadNonce)}`,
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
          : { kind: 'ready', items: query.data };
    }
  }, [query, filter, place.onOpenSyncStatus]);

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
    <RecordRow
      title={store}
      chip={{ label: stageLabel, icon: stage.icon, tone: stage.tone }}
      details={ti('inventory.transfer.list.parts', { count: row.lineCount })}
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
  chips: { marginBottom: space.xs },
});
