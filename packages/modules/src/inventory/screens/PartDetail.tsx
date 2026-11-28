/**
 * PartDetail — one item: what this store has, what it is (its category and fields, codes, phones
 * and tags), and every movement here (counts, takes and put-backs, with who and for which
 * servisan). Owners count it, edit it, or take it off the list; the history stays either way.
 */
import { useDoneNote } from '../../screen-kit/index.js';
import { formatDateTime, t } from '@bolusi/i18n';
import {
  AppShell,
  Banner,
  Button,
  Card,
  Chip,
  color,
  Columns,
  ConfirmSheet,
  Fact,
  FactGrid,
  numeric,
  space,
  Text,
  TextButton,
  Timeline,
  type,
} from '@bolusi/ui';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  ActionErrorBanner,
  QueryView,
  Section,
  type ScreenChrome,
} from '../../screen-kit/screens/views.js';
import { INVENTORY_PERMISSION } from '../constants.js';
import { useArchiveItem, type RusakMove } from '../item-actions.js';
import { ti, type InventoryKey } from '../i18n.js';
import { itemFacts } from '../item-facts.js';
import { movementChange, movementTitle, stockText } from '../labels.js';
import { type ItemDetailRow, type ItemRow } from '../queries.js';
import { useInventoryQuery, useInventoryRuntime } from '../runtime.js';
import { PartCost } from './PartCost.js';

export interface PartDetailProps {
  readonly itemId: string;
  readonly chrome: ScreenChrome;
  readonly onBack: () => void;
  readonly onEdit: (part: ItemDetailRow) => void;
  readonly onCount: (part: ItemRow) => void;
  /** Damaged parts into Rusak, or back into stock. */
  readonly onRusak: (part: ItemRow, move: RusakMove) => void;
  /** What the last step did ("Jumlah stok disimpan."), shown until dismissed. */
  readonly notice: InventoryKey | null;
  readonly onClearNotice: () => void;
  /** Beside the list on a wide screen: the list is in view, so there is no back arrow. */
  readonly hideBack?: boolean | undefined;
  readonly testID?: string | undefined;
}

export function PartDetail({
  itemId,
  chrome,
  onBack,
  onEdit,
  onCount,
  onRusak,
  notice,
  onClearNotice,
  hideBack = false,
  testID = 'inventory.part',
}: PartDetailProps): React.JSX.Element {
  const runtime = useInventoryRuntime();
  const canManage = runtime.hasPermission(INVENTORY_PERMISSION.manageItems);
  const canCount = runtime.hasPermission(INVENTORY_PERMISSION.count);
  const canRestore = runtime.hasPermission(INVENTORY_PERMISSION.restoreRusak);
  const seesCosts = runtime.hasPermission(INVENTORY_PERMISSION.readCost);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const { note: done, say: setDone } = useDoneNote<InventoryKey>((key) => ti(key));
  const archive = useArchiveItem((archived) =>
    setDone(archived ? 'inventory.done.archived' : 'inventory.done.restored'),
  );
  const { runner } = archive;

  const query = useInventoryQuery(
    async (rt) => (await rt.query('getItem', { itemId })).rows[0],
    `part:${itemId}:${String(reloadNonce)}`,
  );
  const part = query.status === 'ready' ? query.data : undefined;
  const shownNotice = done ?? notice;

  const setArchived = (row: ItemDetailRow, archived: boolean): void => {
    setConfirmArchive(false);
    onClearNotice();
    setDone(null);
    archive.setArchived(row, archived);
  };

  return (
    <AppShell
      scrollable
      wide
      title={part?.name ?? ti('inventory.list.title')}
      titleVariant="detail"
      onBack={hideBack ? undefined : onBack}
      backLabel={t('core.action.back')}
      syncChip={chrome.syncChip}
      avatar={chrome.avatar}
      banner={
        runner.errorCode !== null ? (
          <ActionErrorBanner
            errorCode={runner.errorCode}
            onDismiss={runner.clearError}
            testID={`${testID}.error`}
          />
        ) : shownNotice !== null ? (
          <Banner
            variant="info"
            message={ti(shownNotice)}
            onPress={() => {
              setDone(null);
              onClearNotice();
            }}
            testID={`${testID}.notice`}
          />
        ) : undefined
      }
      bottomAction={
        canCount && part !== undefined && !part.archived ? (
          <Button
            label={ti('inventory.action.count')}
            onPress={() => onCount(part)}
            testID={`${testID}.count`}
          />
        ) : undefined
      }
      overlay={
        confirmArchive && part !== undefined ? (
          <ConfirmSheet
            title={ti('inventory.archive.title')}
            message={ti('inventory.archive.message')}
            confirmLabel={ti('inventory.action.archive')}
            onConfirm={() => setArchived(part, true)}
            cancelLabel={t('core.action.cancel')}
            onCancel={() => setConfirmArchive(false)}
            testID={`${testID}.archiveConfirm`}
          />
        ) : undefined
      }
      testID={testID}
    >
      <QueryView
        query={query}
        onBack={onBack}
        onRetry={() => setReloadNonce((n) => n + 1)}
        testID={testID}
      >
        {(row) => (row === undefined ? null : renderPart(row))}
      </QueryView>
    </AppShell>
  );

  /** Damaged parts kept apart: set them aside, or (owners) bring them back. */
  function renderRusak(row: ItemDetailRow): React.JSX.Element | null {
    const toRusak = canCount && !row.archived && row.onHand > 0;
    const fromRusak = canRestore && row.rusak > 0;
    if (!toRusak && !fromRusak) return null;
    return (
      <View style={styles.rusakActions} testID={`${testID}.rusakActions`}>
        {toRusak ? (
          <TextButton
            label={ti('inventory.rusak.toRusak.action')}
            onPress={() => onRusak(row, 'toRusak')}
            disabled={runner.busy}
            testID={`${testID}.toRusak`}
          />
        ) : null}
        {fromRusak ? (
          <TextButton
            label={ti('inventory.rusak.fromRusak.action')}
            onPress={() => onRusak(row, 'fromRusak')}
            disabled={runner.busy}
            testID={`${testID}.fromRusak`}
          />
        ) : null}
      </View>
    );
  }

  function renderPart(row: ItemDetailRow): React.JSX.Element {
    const below = row.onHand < 0;
    const facts = itemFacts(row);
    return (
      <View testID={`${testID}.content`}>
        {/* On a tablet the stock history sits beside the part instead of under it. */}
        <Columns
          testID={`${testID}.columns`}
          start={
            <>
              <Card testID={`${testID}.summary`}>
                <Text style={styles.stockLabel}>{ti('inventory.detail.stockHere')}</Text>
                <Text
                  style={[styles.stock, below ? styles.below : null]}
                  testID={`${testID}.stock`}
                >
                  {stockText(row.onHand)}
                </Text>
                {row.rusak !== 0 ? (
                  <Text style={styles.rusak} testID={`${testID}.rusak`}>
                    {ti('inventory.detail.rusak', { count: row.rusak })}
                  </Text>
                ) : null}
                {below || row.archived ? (
                  <View style={styles.chips}>
                    {below ? (
                      <Chip label={ti('inventory.list.belowZero')} icon="warning" tone="warning" />
                    ) : null}
                    {row.archived ? (
                      <Chip label={ti('inventory.list.archived')} icon="pending" tone="neutral" />
                    ) : null}
                  </View>
                ) : null}
              </Card>

              {seesCosts ? <PartCost itemId={row.id} onBack={onBack} testID={testID} /> : null}

              {renderRusak(row)}

              {facts.length === 0 && !canManage ? null : (
                <Section
                  title={ti('inventory.detail.title')}
                  action={
                    canManage ? (
                      <TextButton
                        label={ti('inventory.action.edit')}
                        onPress={() => onEdit(row)}
                        disabled={runner.busy}
                        testID={`${testID}.edit`}
                      />
                    ) : undefined
                  }
                >
                  {facts.length === 0 ? (
                    <Text style={styles.muted} testID={`${testID}.noDetails`}>
                      {ti('inventory.detail.noDetails')}
                    </Text>
                  ) : null}
                  <FactGrid>
                    {facts.map((fact) => (
                      <Fact
                        key={fact.key}
                        label={fact.label}
                        value={fact.value}
                        wide={fact.wide}
                        testID={`${testID}.${fact.key}`}
                      />
                    ))}
                  </FactGrid>
                </Section>
              )}
            </>
          }
          end={
            <Section title={ti('inventory.detail.history')} testID={`${testID}.history`}>
              {row.movements.length === 0 ? (
                <Text style={styles.muted}>{ti('inventory.detail.noHistory')}</Text>
              ) : (
                <Timeline
                  entries={row.movements.map((movement) => ({
                    key: movement.id,
                    title: `${movementTitle(movement)} · ${movementChange(movement)}`,
                    meta: [formatDateTime(movement.at), movement.userName]
                      .filter((part) => part !== null)
                      .join(' · '),
                    ...(movement.note === null ? {} : { detail: movement.note }),
                  }))}
                  testID={`${testID}.timeline`}
                />
              )}
            </Section>
          }
        />

        {canManage ? (
          <View style={styles.archive}>
            {row.archived ? (
              <TextButton
                label={ti('inventory.action.restore')}
                onPress={() => setArchived(row, false)}
                disabled={runner.busy}
                testID={`${testID}.restore`}
              />
            ) : (
              <TextButton
                label={ti('inventory.action.archive')}
                tone="danger"
                onPress={() => setConfirmArchive(true)}
                disabled={runner.busy}
                testID={`${testID}.archive`}
              />
            )}
          </View>
        ) : null}
      </View>
    );
  }
}

const styles = StyleSheet.create({
  stockLabel: { ...type.caption, color: color.textMuted },
  stock: { ...type.display, color: color.text, ...numeric, marginTop: space.xs },
  below: { color: color.danger },
  rusak: { ...type.bodySm, color: color.textMuted, ...numeric, marginTop: space.xs },
  rusakActions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginLeft: -space.sm },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginTop: space.sm },
  muted: { ...type.bodySm, color: color.textMuted },
  archive: { marginTop: space['2xl'], alignItems: 'flex-start', marginLeft: -space.sm },
});
