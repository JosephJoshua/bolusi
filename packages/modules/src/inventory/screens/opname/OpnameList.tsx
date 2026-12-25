/**
 * OpnameList — the store's stock opnames, newest first: the open one (counting or waiting for its
 * approval) on top, then the past ones. Each row says what it counts, how far it got and its stage.
 * Whoever runs opnames starts the next one here, when none is open.
 */
import { formatDay, t, translateErrorCode } from '@bolusi/i18n';
import { AppShell, Button, List, type ListState } from '@bolusi/ui';
import { memo, useCallback, useMemo, useRef, useState } from 'react';

import type { PlaceHeader, ScreenChrome } from '../../../screen-kit/screens/views.js';
import { RecordRow } from '../../../screen-kit/screens/record-row.js';
import { INVENTORY_PERMISSION } from '../../constants.js';
import { ti } from '../../i18n.js';
import type { OpnameRow } from '../../opname/queries.js';
import { opnameProgressText, opnameScopeText } from '../../opname/view.js';
import type { CategoryRow } from '../../queries.js';
import { useInventoryQuery, useInventoryRuntime } from '../../runtime.js';
import type { OpnameApproval } from '../../opname/approval-state.js';
import { opnameStageChip, readApprovals } from '../../opname/approval.js';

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
      const rows = [
        ...(open === null ? [] : [open]),
        ...history.rows.filter((r) => r.id !== open?.id),
      ];
      return {
        open,
        rows,
        approvals: await readApprovals(
          rt,
          rows.map((row) => row.id),
        ),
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
  const approvals = loaded?.approvals;
  const renderRow = useCallback(
    (row: OpnameRow) => (
      <OpnameListRow
        row={row}
        categories={categories ?? []}
        approval={approvals?.[row.id]}
        selected={row.id === selectedId}
        onOpen={open}
        testID={`${testID}.row.${row.id}`}
      />
    ),
    [open, selectedId, categories, approvals, testID],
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
  readonly approval: OpnameApproval | undefined;
  readonly selected: boolean;
  readonly onOpen: (opnameId: string) => void;
  readonly testID: string;
}

const OpnameListRow = memo(function OpnameListRow({
  row,
  categories,
  approval,
  selected,
  onOpen,
  testID,
}: OpnameListRowProps): React.JSX.Element {
  const chip = opnameStageChip(useInventoryRuntime(), row, approval);
  const scope = opnameScopeText(row, categories);
  const meta = `${row.opnameNumber} · ${formatDay(row.startedAt)}`;
  return (
    <RecordRow
      title={scope}
      chip={chip}
      progress={{
        done: row.countedCount,
        total: row.partCount,
        unit: ti('inventory.opname.progressUnit'),
        label: opnameProgressText(row),
      }}
      meta={meta}
      selected={selected}
      onPress={() => onOpen(row.id)}
      testID={testID}
    />
  );
});
