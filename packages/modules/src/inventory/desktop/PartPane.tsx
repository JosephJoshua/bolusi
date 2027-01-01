// One item beside the parts list: what this store has, what it is (its category and fields, codes,
// phones and tags) and every movement here. Owners correct its stock, edit it or take it off the
// list; the history stays either way. Live like the phone's: a sync redraws it.
import { useDoneNote } from '../../screen-kit/index.js';
import { recordPress, type RecordOpener } from '../../screen-kit/record-opener.js';
import { formatDayTime, holdLastWord, joinFactsWhole, t } from '@bolusi/i18n';
import {
  Banner,
  Button,
  Chip,
  ConfirmDialog,
  Fact,
  FactGrid,
  IconButton,
  Section,
  StatePanel,
  Timeline,
  type TimelineEntry,
} from '@bolusi/ui-web';
import { Archive, Handshake, SearchX, TriangleAlert, X } from 'lucide-react';
import { useState } from 'react';

import { ActionError, HistoryButton, QueryPanel } from '../../screen-kit/desktop/index.js';
import { INVENTORY_PERMISSION, movementRecord } from '../constants.js';
import { useArchiveItem, type RusakMove } from '../item-actions.js';
import { ti } from '../i18n.js';
import { itemFacts } from '../item-facts.js';
import { movementLine, stockText } from '../labels.js';
import type { ItemDetailRow, MovementRow } from '../queries.js';
import { useInventoryQuery, useInventoryRuntime } from '../runtime.js';
import {
  ConsignmentDialog,
  CountDialog,
  ReorderDialog,
  ItemPackDialog,
  OpeningCostDialog,
  PartDialog,
  RusakDialog,
  WorkDialog,
} from './dialogs.js';
import { reorderChip, reorderLines, useItemReorder } from '../reorder-view.js';
import { SupplierWarrantyDialog, SupplierWarrantyRow } from './SupplierWarranty.js';
import { packLine } from '../item-pack-form.js';
import { useItemConsignment } from '../consignment-form.js';
import { optionValue } from '../product-options.js';
import { PartCostSection } from './PartCost.js';
import { ProductOptionsSection } from './ProductOptions.js';
import { SALES_PERMISSION } from '../../sales/constants.js';
import { ItemPricesSection } from '../../sales/desktop/ItemPrices.js';
import { useSetsItemWarranty } from '../../purchasing/claims/item-warranty.js';
import { useOptionalSalesRuntime } from '../../sales/runtime.js';
import { useAverageCost } from '../average-cost.js';
import { useLabelsHere } from '../label-form.js';
import { takesForWork, workTakeOf, type WorkTask } from '../work-take.js';
import { LabelDialog } from './LabelDialog.js';
import { StockElsewhereSection } from './StockElsewhere.js';
import { WaitedItemSection } from './WaitedItem.js';
import { SendDialog } from './transfer-dialogs.js';
import { useArchiveMessage, useSendRusak, type StockAsk } from '../elsewhere-view.js';
import { sentNotice } from '../transfers/form.js';

export interface PartPaneProps {
  readonly itemId: string;
  readonly onClose: () => void;
  /** What the list's last task did ("Barang ditambahkan."), shown until dismissed. */
  readonly notice: string | null;
  readonly onClearNotice: () => void;
  /** Opens another option of the item's product beside the list, with what was done. */
  readonly onOpenPart?: ((itemId: string, notice?: string) => void) | undefined;
  /** Opens the servisan or sale a movement was for; other movements stay plain. */
  readonly openRecord?: RecordOpener | undefined;
}

type Task =
  | 'none'
  | 'edit'
  | 'addOption'
  | 'count'
  | 'archive'
  | 'reorder'
  | 'pack'
  | 'consignment'
  /** Modal awal, over the one typed before; null for the first. */
  | { readonly opening: number | null }
  | 'labels'
  | { readonly ask: StockAsk }
  | { readonly warranty: number | null }
  | { readonly work: WorkTask }
  | RusakMove;

export function PartPane({
  itemId,
  onClose,
  notice,
  onClearNotice,
  onOpenPart,
  openRecord,
}: PartPaneProps): React.JSX.Element {
  const runtime = useInventoryRuntime();
  const canManage = runtime.hasPermission(INVENTORY_PERMISSION.manageItems);
  const canCount = runtime.hasPermission(INVENTORY_PERMISSION.count);
  const canRestore = runtime.hasPermission(INVENTORY_PERMISSION.restoreRusak);
  const seesCosts = runtime.hasPermission(INVENTORY_PERMISSION.readCost);
  const labels = useLabelsHere();
  // Sell prices where the app wires selling too, for people who may see them.
  const sales = useOptionalSalesRuntime();
  const setsWarranty = useSetsItemWarranty();
  const seesPrices = sales?.hasPermission(SALES_PERMISSION.read) ?? false;
  const cost = useAverageCost(itemId);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [task, setTask] = useState<Task>('none');
  const reorderQuery = useItemReorder(itemId);
  const reorder = reorderQuery.status === 'ready' ? reorderQuery.data : null;
  const { note: done, say: setDone } = useDoneNote();
  const archive = useArchiveItem((archived) =>
    setDone(ti(archived ? 'inventory.done.archived' : 'inventory.done.restored')),
  );
  const { runner } = archive;
  const say = (message: string | null): void => {
    onClearNotice();
    setDone(message);
  };

  const query = useInventoryQuery(
    async (rt) => (await rt.query('getItem', { itemId })).rows[0],
    `desk.part:${itemId}:${String(reloadNonce)}`,
  );
  const part = query.status === 'ready' ? query.data : undefined;
  const consignment = useItemConsignment(
    part ?? { id: itemId, consignedBy: null, onHand: 0, rusak: 0, service: true },
    reloadNonce,
  );
  const archiveMessage = useArchiveMessage(part, task === 'archive');
  const sendRusak = useSendRusak();
  const shown = done ?? notice;

  const setArchived = (row: ItemDetailRow, archived: boolean): void => {
    setTask('none');
    say(null);
    archive.setArchived(row, archived);
  };

  const banner =
    runner.errorCode !== null ? (
      <ActionError errorCode={runner.errorCode} onDismiss={runner.clearError} />
    ) : shown !== null ? (
      <Banner
        tone="success"
        message={shown}
        onDismiss={() => say(null)}
        dismissLabel={t('core.action.close')}
      />
    ) : null;

  return (
    <section
      aria-label={part?.name ?? ti('inventory.list.title')}
      data-testid="inventory.desk.part"
      // Focusable so Enter on the list can move the keyboard here.
      tabIndex={-1}
      // In a short window the facts would fill the pane, so there they scroll with the rest.
      className="flex min-h-0 flex-1 flex-col border-l border-border bg-surface focus:outline-none [@media(max-height:700px)]:overflow-y-auto"
    >
      <QueryPanel query={query} onRetry={() => setReloadNonce((n) => n + 1)}>
        {(row) =>
          row === undefined ? (
            <StatePanel
              icon={SearchX}
              title={t('core.errors.ENTITY_NOT_FOUND')}
              action={<Button label={t('core.action.close')} onClick={onClose} />}
              testId="inventory.desk.part.missing"
            />
          ) : (
            <>
              {renderHeader(row)}
              <div className="min-h-0 flex-1 scroll-pane-6 [@media(max-height:700px)]:flex-none [@media(max-height:700px)]:overflow-visible">
                <div className="flex flex-col gap-8 pb-10 pt-4">
                  {banner}
                  {renderBody(row)}
                </div>
              </div>
            </>
          )
        }
      </QueryPanel>
      {part === undefined ? null : renderTask(part)}
    </section>
  );

  function renderHeader(row: ItemDetailRow): React.JSX.Element {
    const below = row.onHand < 0;
    const low = reorder !== null && !row.archived && reorder.needed;
    return (
      <header className="flex flex-col gap-4 border-b border-border px-6 pb-4 pt-4">
        <div className="flex items-start gap-2">
          <h2
            className="min-w-0 flex-1 text-title font-bold text-text"
            data-testid="inventory.desk.part.name"
          >
            {holdLastWord(row.name)}
          </h2>
          <HistoryButton
            record={{ id: row.id, name: row.name }}
            testId="inventory.desk.part.changes"
          />
          <IconButton
            icon={X}
            label={ti('inventory.desk.closePart')}
            className="-mr-2 shrink-0"
            onClick={onClose}
            data-testid="inventory.desk.part.close"
          />
        </div>
        {row.service ? (
          // Jasa keeps no stock: nothing to count, label, set aside or run low.
          <div data-testid="inventory.desk.part.service">
            <p className="text-heading font-semibold text-text">
              {ti('inventory.category.service')}
            </p>
            <p className="text-small text-text-muted">{ti('inventory.detail.serviceNoStock')}</p>
          </div>
        ) : (
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="text-small text-text-muted">{ti('inventory.detail.stockHere')}</p>
              <p
                className={
                  below
                    ? 'tabular text-display font-bold text-danger'
                    : 'tabular text-display font-bold text-text'
                }
                data-testid="inventory.desk.part.stock"
              >
                {stockText(row.onHand)}
              </p>
              {row.rusak !== 0 ? (
                <p
                  className="tabular text-body text-text-muted"
                  data-testid="inventory.desk.part.rusak"
                >
                  {ti('inventory.detail.rusak', { count: row.rusak })}
                </p>
              ) : null}
              {below || low || row.archived ? (
                <div className="mt-2 flex flex-wrap gap-2">
                  {below ? (
                    <Chip
                      label={ti('inventory.list.belowZero')}
                      icon={TriangleAlert}
                      tone="warning"
                    />
                  ) : low ? (
                    <span data-testid="inventory.desk.part.low">
                      <Chip
                        label={reorder === null ? '' : (reorderChip(row, reorder) ?? '')}
                        icon={TriangleAlert}
                        tone="warning"
                      />
                    </span>
                  ) : null}
                  {row.archived ? (
                    <Chip label={ti('inventory.list.archived')} icon={Archive} />
                  ) : null}
                </div>
              ) : null}
            </div>
            <div className="flex flex-wrap gap-2">
              {labels !== null && !row.archived && !row.service ? (
                <Button
                  label={ti('inventory.label.action')}
                  onClick={() => {
                    say(null);
                    setTask('labels');
                  }}
                  disabled={runner.busy}
                  data-testid="inventory.desk.part.labels"
                />
              ) : null}
              {!canCount && takesForWork(runtime, row) ? (
                <Button
                  label={ti('inventory.work.take')}
                  onClick={() => openWork('take')}
                  disabled={runner.busy}
                  data-testid="inventory.desk.part.work"
                />
              ) : null}
              {canCount && !row.archived ? (
                <Button
                  label={ti('inventory.action.count')}
                  onClick={() => {
                    say(null);
                    setTask('count');
                  }}
                  disabled={runner.busy}
                  data-testid="inventory.desk.part.count"
                />
              ) : null}
            </div>
            {/* Whoever counts has it as a quiet move under the two they use more. */}
            {canCount && takesForWork(runtime, row) ? (
              <div>
                <Button
                  label={ti('inventory.work.take')}
                  variant="text"
                  edge="start"
                  onClick={() => openWork('take')}
                  disabled={runner.busy}
                  data-testid="inventory.desk.part.work"
                />
              </div>
            ) : null}
          </div>
        )}
        {row.service || reorder === null ? null : (
          <div
            className="flex items-start justify-between gap-3"
            data-testid="inventory.desk.part.reorder"
          >
            {/* Its Ubah ends on the pane's right edge, as every pane action does. */}
            <div className="min-w-0">
              <p className="tabular text-body text-text">{reorderLines(reorder, row.pack).value}</p>
              {reorderLines(reorder, row.pack).facts.map((fact) => (
                <p key={fact} className="text-small text-text-muted">
                  {fact}
                </p>
              ))}
            </div>
            {canManage && !row.archived ? (
              <Button
                className="-my-1.5"
                edge="end"
                label={ti('inventory.reorder.edit')}
                variant="text"
                onClick={() => {
                  say(null);
                  setTask('reorder');
                }}
                disabled={runner.busy}
                data-testid="inventory.desk.part.reorder.edit"
              />
            ) : null}
          </div>
        )}
      </header>
    );
  }

  function renderBody(row: ItemDetailRow): React.JSX.Element {
    const facts = itemFacts(row);
    return (
      <>
        {seesPrices ? (
          <ItemPricesSection
            itemId={row.id}
            productId={row.productId}
            optionName={optionValue(row)}
            cost={cost}
          />
        ) : null}
        {row.service ? null : <WaitedItemSection itemId={row.id} />}
        {row.archived ? null : (
          <StockElsewhereSection
            part={row}
            onAsk={(ask) => {
              say(null);
              setTask({ ask });
            }}
          />
        )}
        {onOpenPart === undefined ? null : (
          <ProductOptionsSection
            part={row}
            onOpen={(id) => onOpenPart(id)}
            onAdd={() => {
              say(null);
              setTask('addOption');
            }}
          />
        )}
        {seesCosts && !row.service ? (
          <PartCostSection
            itemId={row.id}
            onSetOpening={(opening) => {
              say(null);
              setTask({ opening });
            }}
          />
        ) : null}
        {row.service ? null : (
          // How it is bought, each with its own change at the edge.
          <Section title={ti('inventory.detail.buying')} testId="inventory.desk.part.buying">
            <div className="flex flex-col gap-2">
              {/* A supplier's goods are never bought, so they have no buying unit. */}
              {row.consignedBy !== null ? null : (
                <div
                  className="flex items-start justify-between gap-3"
                  data-testid="inventory.desk.part.pack"
                >
                  <div className="min-w-0">
                    <p className="text-body text-text">{packLine(row.pack)}</p>
                    <p className="text-small text-text-muted">{ti('inventory.pack.label')}</p>
                  </div>
                  {canManage && !row.archived ? (
                    <Button
                      className="-my-1.5"
                      edge="end"
                      label={ti('inventory.pack.edit')}
                      variant="text"
                      onClick={() => {
                        say(null);
                        setTask('pack');
                      }}
                      disabled={runner.busy}
                      data-testid="inventory.desk.part.pack.edit"
                    />
                  ) : null}
                </div>
              )}
              {setsWarranty ? (
                <SupplierWarrantyRow
                  itemId={row.id}
                  editable={!row.archived}
                  onEdit={(days) => {
                    say(null);
                    setTask({ warranty: days });
                  }}
                />
              ) : null}
              {row.consignedBy === null && !(consignment.canSet && !row.archived) ? null : (
                <div
                  className="flex items-start justify-between gap-3"
                  data-testid="inventory.desk.part.consignment"
                >
                  <div className="min-w-0">
                    <p className="flex items-center gap-1.5 text-body text-text">
                      {row.consignedBy === null ? null : (
                        <Handshake aria-hidden className="size-4 shrink-0 text-info" />
                      )}
                      <span className="min-w-0">{consignment.title}</span>
                    </p>
                    {consignment.detail === null ? null : (
                      <p className="tabular text-small text-text-muted">{consignment.detail}</p>
                    )}
                  </div>
                  {consignment.canSet && !row.archived ? (
                    <Button
                      className="-my-1.5"
                      edge="end"
                      label={ti(
                        row.consignedBy === null
                          ? 'inventory.consignment.set'
                          : 'inventory.consignment.edit',
                      )}
                      variant="text"
                      onClick={() => {
                        say(null);
                        setTask('consignment');
                      }}
                      disabled={runner.busy}
                      data-testid="inventory.desk.part.consignment.edit"
                    />
                  ) : null}
                </div>
              )}
            </div>
          </Section>
        )}

        {facts.length === 0 && !canManage ? null : (
          <Section
            title={ti('inventory.detail.title')}
            action={
              canManage ? (
                <Button
                  label={ti('inventory.action.edit')}
                  variant="text"
                  size="sm"
                  className="-my-1"
                  onClick={() => {
                    say(null);
                    setTask('edit');
                  }}
                  disabled={runner.busy}
                  data-testid="inventory.desk.part.edit"
                />
              ) : undefined
            }
            testId="inventory.desk.part.details"
          >
            <FactGrid>
              {facts.map((fact) => (
                <Fact
                  key={fact.key}
                  label={fact.label}
                  value={fact.value}
                  wide={fact.wide}
                  testId={`inventory.desk.part.${fact.key}`}
                />
              ))}
            </FactGrid>
          </Section>
        )}

        {row.service ? null : renderRusak(row)}

        {row.service ? null : (
          <Section title={ti('inventory.detail.history')} testId="inventory.desk.part.history">
            {row.movements.length === 0 ? (
              <p className="text-body text-text-muted">{ti('inventory.detail.noHistory')}</p>
            ) : (
              <Timeline
                entries={row.movements.map((movement) => ({
                  key: movement.id,
                  title: movementLine(movement),
                  meta: joinFactsWhole(
                    [formatDayTime(movement.at), movement.userName].filter((part) => part !== null),
                  ),
                  ...(movement.note === null ? {} : { detail: movement.note }),
                  ...movementPress(movement, row.movements),
                }))}
                testId="inventory.desk.part.timeline"
              />
            )}
          </Section>
        )}

        {canManage ? (
          // The last move on a part, centred at the end like every pane's final action.
          <div className="flex justify-center">
            {row.archived ? (
              <Button
                label={ti('inventory.action.restore')}
                onClick={() => setArchived(row, false)}
                disabled={runner.busy}
                data-testid="inventory.desk.part.restore"
              />
            ) : (
              <Button
                label={ti('inventory.action.archive')}
                variant="dangerText"
                onClick={() => setTask('archive')}
                disabled={runner.busy}
                data-testid="inventory.desk.part.archive"
              />
            )}
          </div>
        ) : null}
      </>
    );
  }

  function openWork(work: WorkTask): void {
    say(null);
    setTask({ work });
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

  /** Damaged parts kept apart: set them aside, or (owners) bring them back. */
  function renderRusak(row: ItemDetailRow): React.JSX.Element | null {
    const moves: RusakMove[] = [
      ...(canCount && !row.archived && row.onHand > 0 ? (['toRusak'] as const) : []),
      ...(canRestore && row.rusak > 0 ? (['fromRusak'] as const) : []),
    ];
    const back = sendRusak(row);
    if (moves.length === 0 && back === null) return null;
    return (
      <div className="-ml-2 flex flex-wrap gap-2" data-testid="inventory.desk.part.rusakActions">
        {moves.map((move) => (
          <Button
            key={move}
            label={ti(`inventory.rusak.${move}.action`)}
            variant="text"
            onClick={() => {
              say(null);
              setTask(move);
            }}
            disabled={runner.busy}
            data-testid={`inventory.desk.part.${move}`}
          />
        ))}
        {back === null ? null : (
          <Button
            label={ti('inventory.transfer.rusak.action')}
            variant="text"
            onClick={() => {
              say(null);
              setTask({ ask: back });
            }}
            disabled={runner.busy}
            data-testid="inventory.desk.part.sendRusak"
          />
        )}
      </div>
    );
  }

  function renderTask(row: ItemDetailRow): React.JSX.Element | null {
    if (typeof task === 'object' && 'opening' in task) {
      return (
        <OpeningCostDialog
          part={row}
          saved={task.opening}
          onClose={() => setTask('none')}
          onDone={() => {
            setTask('none');
            setDone(ti('inventory.opening.done'));
          }}
        />
      );
    }
    if (typeof task === 'object' && 'work' in task) {
      return (
        <WorkDialog
          part={row}
          task={task.work}
          onClose={() => setTask('none')}
          onDone={(said) => {
            setTask('none');
            setReloadNonce((n) => n + 1);
            setDone(said);
          }}
        />
      );
    }
    if (typeof task === 'object' && 'warranty' in task) {
      return (
        <SupplierWarrantyDialog
          itemId={row.id}
          name={row.name}
          days={task.warranty}
          onClose={() => setTask('none')}
          onDone={() => {
            setTask('none');
            setDone(ti('inventory.supplierWarranty.saved'));
          }}
        />
      );
    }
    if (typeof task === 'object') {
      return (
        <SendDialog
          mode={task.ask.place === 'rusak' ? 'send' : 'ask'}
          start={task.ask}
          onClose={() => setTask('none')}
          onDone={() => {
            setTask('none');
            setDone(
              ti(
                task.ask.place === 'rusak' ? sentNotice(task.ask) : 'inventory.request.done.asked',
              ),
            );
          }}
        />
      );
    }
    switch (task) {
      case 'none':
        return null;
      case 'toRusak':
      case 'fromRusak':
        return (
          <RusakDialog
            part={row}
            move={task}
            onClose={() => setTask('none')}
            onDone={() => {
              setTask('none');
              setDone(ti(`inventory.rusak.${task}.done`));
            }}
          />
        );
      case 'pack':
        return (
          <ItemPackDialog
            part={row}
            onClose={() => setTask('none')}
            onDone={(removed) => {
              setTask('none');
              setDone(ti(removed ? 'inventory.pack.removed' : 'inventory.pack.saved'));
            }}
          />
        );
      case 'consignment':
        return (
          <ConsignmentDialog
            part={row}
            consignment={consignment}
            onClose={() => setTask('none')}
            onDone={(removed) => {
              setTask('none');
              setReloadNonce((n) => n + 1);
              setDone(
                ti(removed ? 'inventory.consignment.removed' : 'inventory.consignment.saved'),
              );
            }}
          />
        );
      case 'reorder':
        return reorder === null ? null : (
          <ReorderDialog
            part={row}
            row={reorder}
            onClose={() => setTask('none')}
            onDone={() => {
              setTask('none');
              setDone(ti('inventory.reorder.saved'));
            }}
          />
        );
      case 'edit':
        return (
          <PartDialog
            part={row}
            onClose={() => setTask('none')}
            onDone={() => {
              setTask('none');
              setDone(ti('inventory.done.saved'));
            }}
          />
        );
      case 'addOption':
        return (
          <PartDialog
            optionOf={row}
            onClose={() => setTask('none')}
            onDone={(added) => {
              setTask('none');
              if (onOpenPart === undefined) setDone(ti('inventory.done.added'));
              else onOpenPart(added, ti('inventory.done.added'));
            }}
          />
        );
      case 'labels':
        return labels === null ? null : (
          <LabelDialog
            printer={labels}
            start={[{ id: row.id, name: row.name }]}
            onClose={() => setTask('none')}
            onDone={(message) => {
              setTask('none');
              setDone(message);
            }}
          />
        );
      case 'count':
        return (
          <CountDialog
            part={row}
            onClose={() => setTask('none')}
            onDone={(matched) => {
              setTask('none');
              setDone(ti(matched ? 'inventory.done.countedSame' : 'inventory.done.counted'));
            }}
          />
        );
      case 'archive':
        return (
          <ConfirmDialog
            open
            title={ti('inventory.archive.title', { name: row.name })}
            message={archiveMessage}
            confirmLabel={ti('inventory.action.archive')}
            cancelLabel={t('core.action.back')}
            closeLabel={t('core.action.close')}
            destructive
            onConfirm={() => setArchived(row, true)}
            onCancel={() => setTask('none')}
            testId="inventory.desk.part.archiveConfirm"
          />
        );
    }
  }
}
