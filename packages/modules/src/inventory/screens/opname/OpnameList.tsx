/**
 * OpnameList — the store's stock opnames, newest first: the open one (counting or waiting for its
 * approval) on top, then the past ones. Each row says what it counts, how far it got and its stage.
 * Whoever runs opnames starts the next one here, when none is open.
 */
import { formatDate, t, translateErrorCode } from '@bolusi/i18n';
import {
  AppShell,
  Button,
  Chip,
  color,
  List,
  type ListState,
  space,
  Text,
  touch,
  type,
  Progress,
} from '@bolusi/ui';
import { memo, useCallback, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import type { PlaceHeader, ScreenChrome } from '../../../screen-kit/screens/views.js';
import { INVENTORY_PERMISSION } from '../../constants.js';
import { ti } from '../../i18n.js';
import type { OpnameRow } from '../../opname/queries.js';
import { opnameProgressText, opnameScopeText } from '../../opname/view.js';
import type { CategoryRow } from '../../queries.js';
import { useInventoryQuery, useInventoryRuntime } from '../../runtime.js';
import { stageChip } from './stage.js';

export interface OpnameListProps {
  readonly chrome: ScreenChrome;
  /** The Barang place's title and the switch to its other sections. */
  readonly place: PlaceHeader;
  readonly onOpen: (opnameId: string) => void;
  readonly onStart: () => void;
  /** The opname open beside the list on a wide screen: its row is marked. */
  readonly selectedId?: string | null | undefined;
  readonly testID?: string | undefined;
}

export function OpnameList({
  chrome,
  place,
  onOpen,
  onStart,
  selectedId = null,
  testID = 'inventory.opname',
}: OpnameListProps): React.JSX.Element {
  const runtime = useInventoryRuntime();
  const runs = runtime.hasPermission(INVENTORY_PERMISSION.manageOpname);
  const [reloadNonce, setReloadNonce] = useState(0);
  const query = useInventoryQuery(
    async (rt) => {
      const [current, history, categories] = await Promise.all([
        rt.query('currentOpname', {}),
        rt.query('listOpnames', {}),
        rt.query('listCategories', { includeArchived: true }),
      ]);
      const open = current.rows[0] ?? null;
      return {
        open,
        rows: [...(open === null ? [] : [open]), ...history.rows.filter((r) => r.id !== open?.id)],
        categories: categories.rows,
      };
    },
    `opname.list:${String(reloadNonce)}`,
  );
  const loaded = query.status === 'ready' ? query.data : null;
  const mayStart = runs && loaded !== null && loaded.open === null;

  const listState = useMemo((): ListState<OpnameRow> => {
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
        return query.data.rows.length === 0
          ? { kind: 'empty', empty: { title: ti('inventory.opname.list.empty') } }
          : { kind: 'ready', items: query.data.rows };
    }
  }, [query, place.onOpenSyncStatus]);

  const openRef = useRef(onOpen);
  openRef.current = onOpen;
  const open = useCallback((id: string) => openRef.current(id), []);
  const categories = loaded?.categories;
  const renderRow = useCallback(
    (row: OpnameRow) => (
      <OpnameListRow
        row={row}
        categories={categories ?? []}
        selected={row.id === selectedId}
        onOpen={open}
        testID={`${testID}.row.${row.id}`}
      />
    ),
    [open, selectedId, categories, testID],
  );

  return (
    <AppShell
      title={place.title}
      syncChip={chrome.syncChip}
      avatar={chrome.avatar}
      bottomAction={
        mayStart ? (
          <Button
            label={ti('inventory.opname.list.start')}
            variant={selectedId === null ? 'primary' : 'secondary'}
            onPress={onStart}
            testID={`${testID}.new`}
          />
        ) : undefined
      }
      testID={testID}
    >
      {place.sections}
      <List
        state={listState}
        keyExtractor={(row) => row.id}
        renderRow={renderRow}
        edgeToEdge
        testID={`${testID}.list`}
      />
    </AppShell>
  );
}

interface OpnameListRowProps {
  readonly row: OpnameRow;
  readonly categories: readonly CategoryRow[];
  readonly selected: boolean;
  readonly onOpen: (opnameId: string) => void;
  readonly testID: string;
}

const OpnameListRow = memo(function OpnameListRow({
  row,
  categories,
  selected,
  onOpen,
  testID,
}: OpnameListRowProps): React.JSX.Element {
  const chip = stageChip(row.stage);
  const scope = opnameScopeText(row, categories);
  const meta = `${row.opnameNumber} · ${formatDate(row.startedAt)}`;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={[scope, chip.label, opnameProgressText(row), meta].join(', ')}
      accessibilityState={{ selected }}
      onPress={() => onOpen(row.id)}
      android_ripple={{ color: color.surfaceAlt }}
      style={({ pressed }) => [
        styles.row,
        { backgroundColor: pressed ? color.surfaceAlt : selected ? color.infoBg : color.surface },
      ]}
    >
      <View style={styles.rowTop}>
        <Text style={styles.name}>{scope}</Text>
        <Chip label={chip.label} icon={chip.icon} tone={chip.tone} />
      </View>
      <Progress
        done={row.countedCount}
        total={row.partCount}
        unit={ti('inventory.opname.progressUnit')}
        label={opnameProgressText(row)}
        testID={`${testID}.progress`}
      />
      <Text style={styles.meta}>{meta}</Text>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  row: {
    minHeight: touch.rowMin,
    marginHorizontal: -space.lg,
    paddingVertical: space.md,
    paddingHorizontal: space.lg,
    gap: space.xs,
  },
  // A stage chip that does not fit beside the scope moves under it, never squeezing either.
  rowTop: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: space.sm,
  },
  name: { ...type.bodyBold, color: color.text, flexShrink: 1 },
  details: { ...type.bodySm, color: color.text },
  meta: { ...type.caption, color: color.textMuted },
});
