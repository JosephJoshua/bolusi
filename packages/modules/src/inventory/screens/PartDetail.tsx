/**
 * PartDetail — one item: what this store has, what it is (its category and fields, codes, phones
 * and tags), and every movement here (counts, takes and put-backs, with who and for which
 * servisan). Owners count it, edit it, or take it off the list; the history stays either way.
 */
import { HistoryRow } from '../../screen-kit/screens/history-row.js';
import { recordPress, type RecordOpener } from '../../screen-kit/record-opener.js';
import { useDoneNote } from '../../screen-kit/index.js';
import { formatDayTime, joinFactsWhole, t } from '@bolusi/i18n';
import {
  AppShell,
  Banner,
  BottomActions,
  Button,
  Card,
  Chip,
  color,
  Columns,
  ConfirmSheet,
  Fact,
  FactGrid,
  Icon,
  InlineAction,
  NameLine,
  numeric,
  size,
  space,
  Text,
  TextButton,
  Timeline,
  type TimelineEntry,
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
import { INVENTORY_PERMISSION, movementRecord } from '../constants.js';
import { useArchiveMessage, useSendRusak, type StockAsk } from '../elsewhere-view.js';
import { useArchiveItem, type RusakMove } from '../item-actions.js';
import { ti, type InventoryKey } from '../i18n.js';
import { itemFacts } from '../item-facts.js';
import { movementLine, stockText } from '../labels.js';
import type { ItemDetailRow, ItemRow, MovementRow } from '../queries.js';
import { useInventoryQuery, useInventoryRuntime } from '../runtime.js';
import { ReorderSheet } from './ReorderSheet.js';
import { takesForWork, workTakeOf, type WorkTask } from '../work-take.js';
import { WorkSheet } from './WorkSheet.js';
import { ItemPackSheet } from './ItemPackSheet.js';
import { ConsignmentStep } from './ConsignmentStep.js';
import { useItemConsignment, type ItemConsignment } from '../consignment-form.js';
import { packLine } from '../item-pack-form.js';
import { PartCost } from './PartCost.js';
import { StockElsewhereSection } from './StockElsewhere.js';
import { WaitedItemSection } from './WaitedItem.js';
import { ProductOptions } from './ProductOptions.js';
import { reorderChip, reorderLines, useItemReorder } from '../reorder-view.js';
import { useSetsItemWarranty } from '../../purchasing/claims/item-warranty.js';
import { SupplierWarrantyRow, SupplierWarrantySheet } from './SupplierWarranty.js';
import { SALES_PERMISSION } from '../../sales/constants.js';
import type { PriceEdit } from '../../sales/item-prices.js';
import { useOptionalSalesRuntime } from '../../sales/runtime.js';
import { ItemPrices } from '../../sales/screens/ItemPrices.js';
import { useAverageCost } from '../average-cost.js';

export interface PartDetailProps {
  readonly itemId: string;
  readonly chrome: ScreenChrome;
  readonly onBack: () => void;
  readonly onEdit: (part: ItemDetailRow) => void;
  readonly onCount: (part: ItemRow) => void;
  /** Damaged parts into Rusak, or back into stock. */
  readonly onRusak: (part: ItemRow, move: RusakMove) => void;
  /** Modal awal: what counted stock cost a piece, while the part has no cost here. */
  readonly onSetOpening: (part: ItemDetailRow, saved: number | null) => void;
  /** Changes one of the item's sell price lists, where the app wires selling. */
  readonly onEditPrices?:
    ((part: ItemDetailRow, list: PriceEdit, cost: number | null) => void) | undefined;
  /** Opens another option of the item's product. */
  readonly onOpenPart?: ((itemId: string) => void) | undefined;
  /** Adds options to the item's product ("Tambah pilihan"). */
  readonly onAddOption?: ((part: ItemDetailRow) => void) | undefined;
  /** Opens the servisan or sale a movement was for; other movements stay plain. */
  readonly openRecord?: RecordOpener | undefined;
  /** Opens Minta barang asking another store for this part; absent where it cannot open. */
  readonly onAskStock?: ((ask: StockAsk) => void) | undefined;
  /** Cetak label for this part; absent where labels do not print. */
  readonly onLabels?: ((part: ItemDetailRow) => void) | undefined;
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
  onSetOpening,
  onEditPrices,
  onOpenPart,
  onAddOption,
  openRecord,
  onAskStock,
  onLabels,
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
  // Sell prices where the app wires selling too, for people who may see them.
  const sales = useOptionalSalesRuntime();
  const seesPrices = sales?.hasPermission(SALES_PERMISSION.read) ?? false;
  const cost = useAverageCost(itemId);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [editingReorder, setEditingReorder] = useState(false);
  const [editingPack, setEditingPack] = useState(false);
  const reorderQuery = useItemReorder(itemId);
  const reorder = reorderQuery.status === 'ready' ? reorderQuery.data : null;
  const setsWarranty = useSetsItemWarranty();
  const [editingWarranty, setEditingWarranty] = useState<{ readonly days: number | null } | null>(
    null,
  );
  const [working, setWorking] = useState<WorkTask | null>(null);
  const [editingConsignment, setEditingConsignment] = useState(false);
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
  const archiveMessage = useArchiveMessage(part, confirmArchive);
  const sendRusak = useSendRusak();
  const { note: workDone, say: sayWork } = useDoneNote();
  const shownNotice = workDone ?? (done === null && notice === null ? null : ti((done ?? notice)!));
  const consignment = useItemConsignment(
    part ?? { id: itemId, consignedBy: null, onHand: 0, rusak: 0, service: true },
    reloadNonce,
  );

  const setArchived = (row: ItemDetailRow, archived: boolean): void => {
    setConfirmArchive(false);
    onClearNotice();
    setDone(null);
    archive.setArchived(row, archived);
  };

  if (editingConsignment && part !== undefined) {
    return (
      <ConsignmentStep
        chrome={chrome}
        item={part}
        consignment={consignment}
        onDone={(removed) => {
          setEditingConsignment(false);
          setReloadNonce((n) => n + 1);
          setDone(removed ? 'inventory.consignment.removed' : 'inventory.consignment.saved');
        }}
        onClose={() => setEditingConsignment(false)}
        testID={`${testID}.consignmentStep`}
      />
    );
  }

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
            message={shownNotice}
            onPress={() => {
              setDone(null);
              sayWork(null);
              onClearNotice();
            }}
            testID={`${testID}.notice`}
          />
        ) : undefined
      }
      bottomAction={
        part === undefined || part.archived ? undefined : (
          <BottomActions
            primary={
              canCount && !part.service ? (
                <Button
                  label={ti('inventory.action.count')}
                  onPress={() => onCount(part)}
                  testID={`${testID}.count`}
                />
              ) : takesForWork(runtime, part) ? (
                <Button
                  label={ti('inventory.work.take')}
                  onPress={() => openWork('take')}
                  testID={`${testID}.work`}
                />
              ) : undefined
            }
            more={
              onLabels === undefined || part.service ? undefined : (
                <Button
                  label={ti('inventory.label.action')}
                  variant="secondary"
                  onPress={() => onLabels(part)}
                  testID={`${testID}.labels`}
                />
              )
            }
          />
        )
      }
      overlay={
        confirmArchive && part !== undefined ? (
          <ConfirmSheet
            title={ti('inventory.archive.title', { name: part.name })}
            message={archiveMessage}
            confirmLabel={ti('inventory.action.archive')}
            onConfirm={() => setArchived(part, true)}
            cancelLabel={t('core.action.back')}
            onCancel={() => setConfirmArchive(false)}
            testID={`${testID}.archiveConfirm`}
          />
        ) : editingReorder && part !== undefined && reorder !== null ? (
          <ReorderSheet
            itemId={part.id}
            name={part.name}
            row={reorder}
            onDone={() => {
              setEditingReorder(false);
              setDone('inventory.reorder.saved');
            }}
            onClose={() => setEditingReorder(false)}
            testID={`${testID}.reorderSheet`}
          />
        ) : editingWarranty !== null && part !== undefined ? (
          <SupplierWarrantySheet
            itemId={part.id}
            name={part.name}
            days={editingWarranty.days}
            onDone={() => {
              setEditingWarranty(null);
              setDone('inventory.supplierWarranty.saved');
            }}
            onClose={() => setEditingWarranty(null)}
            testID={`${testID}.supplierWarrantySheet`}
          />
        ) : working !== null && part !== undefined ? (
          <WorkSheet
            item={part}
            task={working}
            onDone={(said) => {
              setWorking(null);
              setReloadNonce((n) => n + 1);
              sayWork(said);
            }}
            onClose={() => setWorking(null)}
            testID={`${testID}.workSheet`}
          />
        ) : editingPack && part !== undefined ? (
          <ItemPackSheet
            itemId={part.id}
            name={part.name}
            pack={part.pack}
            onDone={(removed) => {
              setEditingPack(false);
              setDone(removed ? 'inventory.pack.removed' : 'inventory.pack.saved');
            }}
            onClose={() => setEditingPack(false)}
            testID={`${testID}.packSheet`}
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

  function openWork(task: WorkTask): void {
    onClearNotice();
    setDone(null);
    sayWork(null);
    setWorking(task);
  }

  /** What a line of the history opens: its record, or putting back what was taken for work. */
  function movementPress(
    movement: MovementRow,
    history: readonly MovementRow[],
  ): Pick<TimelineEntry, 'onPress' | 'action'> {
    const take = workTakeOf(movement, history, runtime);
    if (take !== null)
      return { onPress: () => openWork(take), action: ti('inventory.work.putBackShort') };
    return { onPress: recordPress(movementRecord(movement), movement.at, openRecord) };
  }

  /** Damaged parts kept apart: set them aside beside the stock, or (owners) bring them back beside Rusak. */
  function rusakAction(
    row: ItemDetailRow,
    move: 'toRusak' | 'fromRusak',
  ): React.JSX.Element | null {
    const offered =
      move === 'toRusak'
        ? canCount && !row.archived && row.onHand > 0
        : canRestore && row.rusak > 0;
    if (!offered) return null;
    return (
      <TextButton
        label={ti(`inventory.rusak.${move}.action`)}
        onPress={() => onRusak(row, move)}
        disabled={runner.busy}
        testID={`${testID}.${move}`}
      />
    );
  }

  /** Broken parts a Gudang takes back, as a Kiriman from Rusak into its Rusak. */
  function sendRusakAction(row: ItemDetailRow): React.JSX.Element | null {
    const draft = onAskStock === undefined ? null : sendRusak(row);
    if (draft === null || onAskStock === undefined) return null;
    return (
      <TextButton
        label={ti('inventory.transfer.rusak.action')}
        edge="start"
        onPress={() => onAskStock(draft)}
        disabled={runner.busy}
        testID={`${testID}.sendRusak`}
      />
    );
  }

  /** Whose goods it is: always said for Titip jual; for the store's own only where it can be set. */
  function consignmentRow(row: ItemDetailRow, view: ItemConsignment): React.JSX.Element | null {
    const offered = view.canSet && !row.archived;
    if (row.consignedBy === null && !offered) return null;
    return (
      <InlineAction
        action={
          offered ? (
            <TextButton
              label={ti(
                row.consignedBy === null
                  ? 'inventory.consignment.set'
                  : 'inventory.consignment.edit',
              )}
              onPress={() => setEditingConsignment(true)}
              disabled={runner.busy}
              testID={`${testID}.consignment.edit`}
            />
          ) : null
        }
      >
        <View testID={`${testID}.consignment`}>
          <View style={styles.consigned}>
            {row.consignedBy === null ? null : (
              <Icon name="consigned" size={size.iconChip} color={color.info} />
            )}
            <Text style={[styles.minimum, styles.consignedText]}>{view.title}</Text>
          </View>
          {view.detail === null ? null : <Text style={styles.minimumSource}>{view.detail}</Text>}
        </View>
      </InlineAction>
    );
  }

  function renderPart(row: ItemDetailRow): React.JSX.Element {
    const below = row.onHand < 0;
    const low = reorder !== null && !row.archived && reorder.needed;
    const facts = itemFacts(row);
    return (
      <View testID={`${testID}.content`}>
        {/* On a tablet the stock history sits beside the part instead of under it. */}
        <Columns
          testID={`${testID}.columns`}
          start={
            <>
              {row.service ? (
                // Jasa keeps no stock: nothing to count, set aside or run low.
                <Card testID={`${testID}.summary`}>
                  <Text style={styles.serviceTitle} testID={`${testID}.service`}>
                    {ti('inventory.category.service')}
                  </Text>
                  <Text style={styles.stockLabel}>{ti('inventory.detail.serviceNoStock')}</Text>
                </Card>
              ) : (
                <Card testID={`${testID}.summary`}>
                  <Text style={styles.stockLabel}>{ti('inventory.detail.stockHere')}</Text>
                  <InlineAction action={rusakAction(row, 'toRusak')}>
                    <Text
                      style={[styles.stock, below ? styles.below : null]}
                      testID={`${testID}.stock`}
                    >
                      {stockText(row.onHand)}
                    </Text>
                  </InlineAction>
                  {below || low || row.archived ? (
                    <View style={styles.chips}>
                      {below ? (
                        <Chip
                          label={ti('inventory.list.belowZero')}
                          icon="warning"
                          tone="warning"
                        />
                      ) : low ? (
                        <Chip
                          label={reorder === null ? '' : (reorderChip(row, reorder) ?? '')}
                          icon="warning"
                          tone="warning"
                          testID={`${testID}.low`}
                        />
                      ) : null}
                      {row.archived ? (
                        <Chip label={ti('inventory.list.archived')} icon="pending" tone="neutral" />
                      ) : null}
                    </View>
                  ) : null}
                  {row.rusak !== 0 ? (
                    <InlineAction action={rusakAction(row, 'fromRusak')}>
                      <Text style={styles.rusak} testID={`${testID}.rusak`}>
                        {ti('inventory.detail.rusak', { count: row.rusak })}
                      </Text>
                    </InlineAction>
                  ) : null}
                  {sendRusakAction(row)}
                  {reorder === null ? null : (
                    // The change stands beside the state while both fit on one line, else beside the facts.
                    <View style={styles.reorder} testID={`${testID}.reorder`}>
                      <NameLine
                        name={reorderLines(reorder, row.pack).value}
                        end={
                          canManage && !row.archived ? (
                            <TextButton
                              label={ti('inventory.reorder.edit')}
                              onPress={() => setEditingReorder(true)}
                              disabled={runner.busy}
                              edge="end"
                              testID={`${testID}.reorder.edit`}
                            />
                          ) : null
                        }
                      >
                        {reorderLines(reorder, row.pack).facts.map((fact) => (
                          <Text key={fact} style={styles.minimumSource}>
                            {fact}
                          </Text>
                        ))}
                      </NameLine>
                    </View>
                  )}
                  {/* Whoever counts has Koreksi stok in the bar; taking for work waits here. */}
                  {canCount && takesForWork(runtime, row) ? (
                    <View style={styles.reorder}>
                      <TextButton
                        label={ti('inventory.work.take')}
                        edge="start"
                        onPress={() => openWork('take')}
                        disabled={runner.busy}
                        testID={`${testID}.work`}
                      />
                    </View>
                  ) : null}
                </Card>
              )}

              {seesPrices ? (
                <ItemPrices
                  itemId={row.id}
                  forProduct={row.productId !== null}
                  onEdit={(list) => onEditPrices?.(row, list, cost)}
                  cost={cost}
                  onBack={onBack}
                  testID={testID}
                />
              ) : null}
              {row.service ? null : (
                <WaitedItemSection itemId={row.id} testID={`${testID}.waited`} />
              )}
              {row.archived ? null : (
                <StockElsewhereSection
                  part={row}
                  onAsk={onAskStock}
                  testID={`${testID}.elsewhere`}
                />
              )}
              {onOpenPart === undefined || onAddOption === undefined ? null : (
                <ProductOptions
                  part={row}
                  onOpen={onOpenPart}
                  onAdd={onAddOption}
                  onBack={onBack}
                  testID={testID}
                />
              )}
              {seesCosts && !row.service ? (
                <PartCost
                  itemId={row.id}
                  onBack={onBack}
                  onSetOpening={(saved) => onSetOpening(row, saved)}
                  testID={testID}
                />
              ) : null}
              {row.service ? null : (
                <Section title={ti('inventory.detail.buying')} testID={`${testID}.buying`}>
                  {/* A supplier's goods are never bought, so they have no buying unit. */}
                  {row.consignedBy !== null ? null : (
                    <InlineAction
                      action={
                        canManage && !row.archived ? (
                          <TextButton
                            label={ti('inventory.pack.edit')}
                            onPress={() => setEditingPack(true)}
                            disabled={runner.busy}
                            testID={`${testID}.pack.edit`}
                          />
                        ) : null
                      }
                    >
                      <View testID={`${testID}.pack`}>
                        <Text style={styles.minimum}>{packLine(row.pack)}</Text>
                        <Text style={styles.minimumSource}>{ti('inventory.pack.label')}</Text>
                      </View>
                    </InlineAction>
                  )}
                  {setsWarranty ? (
                    <SupplierWarrantyRow
                      itemId={row.id}
                      editable={!row.archived}
                      onEdit={(days) => setEditingWarranty({ days })}
                      testID={`${testID}.supplierWarranty`}
                    />
                  ) : null}
                  {consignmentRow(row, consignment)}
                </Section>
              )}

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
            row.service ? null : (
              <Section title={ti('inventory.detail.history')} testID={`${testID}.history`}>
                {row.movements.length === 0 ? (
                  <Text style={styles.muted}>{ti('inventory.detail.noHistory')}</Text>
                ) : (
                  <Timeline
                    entries={row.movements.map((movement) => ({
                      key: movement.id,
                      title: movementLine(movement),
                      meta: joinFactsWhole(
                        [formatDayTime(movement.at), movement.userName].filter(
                          (part) => part !== null,
                        ),
                      ),
                      ...(movement.note === null ? {} : { detail: movement.note }),
                      ...movementPress(movement, row.movements),
                    }))}
                    testID={`${testID}.timeline`}
                  />
                )}
              </Section>
            )
          }
        />

        <HistoryRow record={{ id: row.id, name: row.name }} testID={`${testID}.history`} />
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
  serviceTitle: { ...type.heading, color: color.text },
  stock: { ...type.display, color: color.text, ...numeric, marginTop: space.xs },
  below: { color: color.danger },
  rusak: { ...type.bodySm, color: color.textMuted, ...numeric, marginTop: space.xs },
  minimum: {
    ...type.bodySm,
    fontWeight: '600',
    color: color.text,
    ...numeric,
    marginTop: space.sm,
  },
  reorder: { marginTop: space.sm },
  minimumSource: { ...type.caption, color: color.textMuted },
  consigned: { flexDirection: 'row', alignItems: 'center', gap: space.xs, marginTop: space.sm },
  consignedText: { marginTop: 0, flexShrink: 1 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginTop: space.sm },
  muted: { ...type.bodySm, color: color.textMuted },
  archive: { marginTop: space['2xl'], alignItems: 'flex-start', marginLeft: -space.sm },
});
