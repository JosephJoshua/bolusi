// One transfer beside the list: the other store, each part with how many arrived, and what happened
// since. The receiving store receives from here; the sender cancels before anything arrived; the
// sending owner settles what is left open. It reads and offers what the phone's does (transfers/view).
import { t } from '@bolusi/i18n';
import { useCancelTransfer } from '../transfers/actions.js';
import {
  Banner,
  Button,
  Chip,
  ConfirmDialog,
  Fact,
  FactGrid,
  IconButton,
  Menu,
  RecordNumber,
  Section,
  StatePanel,
  Timeline,
} from '@bolusi/ui-web';
import { Ellipsis, SearchX, X } from 'lucide-react';
import { useState } from 'react';

import { useDoneNote } from '../../screen-kit/index.js';
import { ActionError, QueryPanel } from '../../screen-kit/desktop/index.js';
import { ti, type InventoryKey } from '../i18n.js';
import { useInventoryQuery, useInventoryRuntime } from '../runtime.js';
import { otherStoreText } from '../transfers/form.js';
import type { TransferDetailRow } from '../transfers/queries.js';
import { useStores } from '../transfers/stores.js';
import {
  lineProgress,
  lineStatus,
  sentLine,
  overWarning,
  transferHistory,
  transferLead,
  transferMoreMoves,
  voidableArrival,
} from '../transfers/view.js';
import { CHIP_ICON } from '../../screen-kit/desktop/chip-icon.js';
import { ReceiveTransferDialog, SettleDialog, VoidArrivalDialog } from './transfer-dialogs.js';
import { LinePrice, LinePriceDialog, ShippingTotal } from './ShippingPrices.js';
import { TrackingDialog } from './TrackingDialog.js';
import { canTrack, lateHint, trackingFacts, transferChip } from '../transfers/tracking-forms.js';
import {
  canPriceLine,
  useLinePrices,
  useShippingPriceAccess,
} from '../transfers/shipping-price-forms.js';
import type { ShippingPriceRow } from '../transfers/shipping-price-queries.js';

export interface TransferPaneProps {
  readonly transferId: string;
  readonly onClose: () => void;
  /** What the list's last task did ("Barang dikirim."), shown until dismissed. */
  readonly notice: InventoryKey | null;
  readonly onClearNotice: () => void;
}

type Task = 'none' | 'receive' | 'settle' | 'cancel' | 'voidArrival' | 'linePrice' | 'tracking';

export function TransferPane({
  transferId,
  onClose,
  notice,
  onClearNotice,
}: TransferPaneProps): React.JSX.Element {
  const runtime = useInventoryRuntime();
  const cancelTransfer = useCancelTransfer(() => say('inventory.transfer.done.cancelled'));
  const { runner } = cancelTransfer;
  const stores = useStores();
  const [reloadNonce, setReloadNonce] = useState(0);
  const [task, setTask] = useState<Task>('none');
  const shippingAccess = useShippingPriceAccess();
  const [pricing, setPricing] = useState<ShippingPriceRow | null>(null);
  const { note: done, say: setDone } = useDoneNote<InventoryKey>((key) => ti(key));
  const say = (key: InventoryKey | null): void => {
    onClearNotice();
    setDone(key);
  };
  const query = useInventoryQuery(
    async (rt) => (await rt.query('getTransfer', { transferId })).rows[0],
    `desk.transfer:${transferId}:${String(reloadNonce)}`,
  );
  const transfer = query.status === 'ready' ? query.data : undefined;
  const prices = useLinePrices(transfer, shippingAccess, reloadNonce);
  const shown = done ?? notice;
  const testId = 'inventory.desk.transfer';

  const cancel = (row: TransferDetailRow): void => {
    setTask('none');
    say(null);
    cancelTransfer.cancel(row);
  };
  const start = (next: Task): void => {
    say(null);
    setTask(next);
  };

  const banner =
    runner.errorCode !== null ? (
      <ActionError errorCode={runner.errorCode} onDismiss={runner.clearError} />
    ) : shown !== null ? (
      <Banner
        tone="success"
        message={ti(shown)}
        onDismiss={() => say(null)}
        dismissLabel={t('core.action.close')}
      />
    ) : null;

  return (
    <section
      aria-label={transfer?.transferNumber ?? ti('inventory.transfer.section')}
      data-testid={testId}
      // Focusable so Enter on the list can move the keyboard here.
      tabIndex={-1}
      className="flex min-h-0 flex-1 flex-col border-l border-border bg-surface focus:outline-none"
    >
      <QueryPanel query={query} onRetry={() => setReloadNonce((n) => n + 1)}>
        {(row) =>
          row === undefined ? (
            <StatePanel
              icon={SearchX}
              title={t('core.errors.ENTITY_NOT_FOUND')}
              action={<Button label={t('core.action.close')} onClick={onClose} />}
              testId={`${testId}.missing`}
            />
          ) : (
            <>
              {renderHeader(row)}
              <div className="min-h-0 flex-1 overflow-y-auto">
                <div className="flex flex-col gap-8 px-6 pb-10 pt-4">
                  {banner}
                  {renderBody(row)}
                </div>
              </div>
            </>
          )
        }
      </QueryPanel>
      {transfer === undefined ? null : renderTask(transfer)}
    </section>
  );

  function renderHeader(row: TransferDetailRow): React.JSX.Element {
    const { primary, settleLabel } = transferLead(row, runtime);
    const more = transferMoreMoves(row, runtime);
    // The late banner in the body says "terlambat" once, unless the over warning took its place.
    const chip = transferChip(row, runtime.now?.() ?? Date.now(), overWarning(row) === null);
    return (
      <header className="flex flex-col gap-4 border-b border-border px-6 pb-4 pt-4">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <h2 className="text-title font-bold text-text" data-testid={`${testId}.store`}>
              {otherStoreText(row, stores)}
            </h2>
            <p>
              <RecordNumber value={row.transferNumber} muted testId={`${testId}.number`} />
            </p>
          </div>
          {/* The rarer moves ("Lainnya") wait quietly beside close, as on an order. */}
          <div className="-mr-2 flex shrink-0 items-center gap-1">
            {more.length === 0 ? null : (
              <Menu
                trigger={
                  <Button
                    size="sm"
                    icon={Ellipsis}
                    label={ti('inventory.transfer.action.more')}
                    disabled={runner.busy}
                    data-testid={`${testId}.more`}
                  />
                }
                items={more.map((move) => ({
                  key: move.key,
                  label: ti('inventory.transfer.voidArrival.action'),
                  tone: 'danger' as const,
                  onSelect: () => start('voidArrival'),
                }))}
              />
            )}
            <IconButton
              icon={X}
              label={ti('inventory.transfer.desk.close')}
              onClick={onClose}
              data-testid={`${testId}.close`}
            />
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span data-testid={`${testId}.stage`}>
              <Chip label={chip.label} icon={CHIP_ICON[chip.icon]} tone={chip.tone} />
            </span>
            <span className="text-small text-text-muted">{sentLine(row)}</span>
          </div>
          {primary === null ? null : (
            <Button
              label={ti(primary === 'receive' ? 'inventory.transfer.action.receive' : settleLabel)}
              variant="primary"
              onClick={() => start(primary)}
              disabled={runner.busy}
              data-testid={`${testId}.${primary}`}
            />
          )}
        </div>
      </header>
    );
  }

  function renderBody(row: TransferDetailRow): React.JSX.Element {
    const { steps, settleQuietly } = transferLead(row, runtime);
    const warning = overWarning(row);
    const late = lateHint(row, runtime.now?.() ?? Date.now());
    const history = transferHistory(row);
    const facts = trackingFacts(row);
    const tracks = canTrack(row, runtime);
    return (
      <>
        {warning !== null ? (
          <div data-testid={`${testId}.hint`}>
            <Banner tone="warning" message={ti(warning)} />
          </div>
        ) : late !== null ? (
          <div data-testid={`${testId}.lateHint`}>
            <Banner tone="warning" message={late} />
          </div>
        ) : null}
        {row.note === null ? null : (
          <p className="text-body text-text" data-testid={`${testId}.note`}>
            {row.note}
          </p>
        )}

        {facts.length === 0 && !tracks ? null : (
          <Section
            title={ti('inventory.tracking.section')}
            action={
              tracks ? (
                <Button
                  label={ti(
                    facts.length === 0 ? 'inventory.tracking.add' : 'inventory.tracking.edit',
                  )}
                  variant="text"
                  size="sm"
                  className="-my-1"
                  onClick={() => setTask('tracking')}
                  disabled={runner.busy}
                  data-testid={`${testId}.track`}
                />
              ) : undefined
            }
            testId={`${testId}.tracking`}
          >
            {facts.length === 0 ? (
              <p className="text-small text-text-muted">{ti('inventory.tracking.empty')}</p>
            ) : (
              <FactGrid>
                {facts.map((fact) => (
                  <Fact
                    key={fact.key}
                    label={fact.label}
                    value={fact.value}
                    wide={fact.wide}
                    testId={`${testId}.tracking.${fact.key}`}
                  />
                ))}
              </FactGrid>
            )}
          </Section>
        )}

        <Section
          title={ti('inventory.transfer.detail.lines')}
          action={
            settleQuietly ? (
              <Button
                label={ti('inventory.transfer.action.settle')}
                variant="text"
                size="sm"
                className="-my-1"
                onClick={() => start('settle')}
                disabled={runner.busy}
                data-testid={`${testId}.settleQuiet`}
              />
            ) : undefined
          }
          testId={`${testId}.lines`}
        >
          <ul>
            {row.lines.map((line) => {
              const status = lineStatus(line, row.stage);
              const price = prices.of(line.itemId);
              return (
                <li
                  key={line.itemId}
                  className="flex flex-col gap-0.5 border-b border-border py-2 last:border-b-0"
                  data-testid={`${testId}.line.${line.itemId}`}
                >
                  <span className="text-body text-text">{line.name}</span>
                  <span className="tabular text-small text-text-muted">
                    {lineProgress(line)}
                    {status === null ? null : (
                      <>
                        {' · '}
                        <span
                          className={
                            status.tone === 'danger'
                              ? 'font-semibold text-danger'
                              : 'font-semibold text-warning'
                          }
                          data-testid={`${testId}.line.${line.itemId}.status`}
                        >
                          {status.text}
                        </span>
                      </>
                    )}
                  </span>
                  {price === undefined ? null : (
                    <div className="pt-1">
                      <LinePrice
                        row={price}
                        editable={canPriceLine(price, row, shippingAccess)}
                        onEdit={() => {
                          setPricing(price);
                          setTask('linePrice');
                        }}
                        testId={`${testId}.shippingPrice.${line.itemId}`}
                      />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          <ShippingTotal
            prices={prices}
            onRetry={() => setReloadNonce((n) => n + 1)}
            testId={testId}
          />
        </Section>

        {history.length === 0 ? null : (
          <Section title={ti('inventory.transfer.detail.history')} testId={`${testId}.history`}>
            <Timeline entries={history} testId={`${testId}.timeline`} />
          </Section>
        )}

        {steps.includes('cancel') ? (
          <div>
            <Button
              label={ti('inventory.transfer.action.cancel')}
              variant="dangerText"
              edge="start"
              onClick={() => start('cancel')}
              disabled={runner.busy}
              data-testid={`${testId}.cancel`}
            />
          </div>
        ) : null}
      </>
    );
  }

  function renderTask(row: TransferDetailRow): React.JSX.Element | null {
    switch (task) {
      case 'none':
        return null;
      case 'tracking':
        return (
          <TrackingDialog
            transfer={row}
            onClose={() => setTask('none')}
            onDone={() => {
              setTask('none');
              setReloadNonce((n) => n + 1);
              setDone('inventory.tracking.saved');
            }}
          />
        );
      case 'linePrice':
        return pricing === null ? null : (
          <LinePriceDialog
            transferId={row.id}
            row={pricing}
            onClose={() => setTask('none')}
            onDone={() => {
              setTask('none');
              setReloadNonce((n) => n + 1);
              setDone('inventory.shippingPrice.saved');
            }}
          />
        );
      case 'receive':
        return (
          <ReceiveTransferDialog
            transfer={row}
            onClose={() => setTask('none')}
            onDone={() => {
              setTask('none');
              setDone('inventory.transfer.done.received');
            }}
          />
        );
      case 'voidArrival': {
        const arrival = voidableArrival(row, runtime);
        return arrival === null ? null : (
          <VoidArrivalDialog
            transfer={row}
            arrival={arrival}
            onClose={() => setTask('none')}
            onDone={() => {
              setTask('none');
              setDone('inventory.transfer.done.arrivalVoided');
            }}
          />
        );
      }
      case 'settle':
        return (
          <SettleDialog
            transfer={row}
            onClose={() => setTask('none')}
            onDone={() => {
              setTask('none');
              setDone('inventory.transfer.done.settled');
            }}
          />
        );
      case 'cancel':
        return (
          <ConfirmDialog
            open
            title={ti('inventory.transfer.cancel.title')}
            message={ti('inventory.transfer.cancel.message')}
            confirmLabel={ti('inventory.transfer.action.cancel')}
            cancelLabel={t('core.action.back')}
            closeLabel={t('core.action.close')}
            destructive
            onConfirm={() => cancel(row)}
            onCancel={() => setTask('none')}
            testId={`${testId}.cancelConfirm`}
          />
        );
    }
  }
}
