// One supplier on the counter PC, opened from the suppliers' list: what this store still has running
// with them (bills left to pay, orders with parts to come, returns with parts still there) and its
// credit. A record opens beside the Belanja table; "Pesan barang" starts an order to them.
import { formatDate, formatMoney, formatPhone, t } from '@bolusi/i18n';
import { Button, Chip, Dialog, Tabs } from '@bolusi/ui-web';
import { Plus } from 'lucide-react';
import { useState } from 'react';

import { QueryPanel } from '../../screen-kit/desktop/index.js';
import { useDoneNote, useToastScope } from '../../screen-kit/index.js';
import { notaText } from '../bills/bill-form.js';
import { buysParts } from '../constants.js';
import { tp } from '../i18n.js';
import { billChipIn, billRowLines, wholeParts } from '../payments/pay-form.js';
import { STAGE_CHIP } from '../order-form.js';
import { STAGE_ICON } from './stage.js';
import { returnChip, returnProgress } from '../returns/return-form.js';
import { usePurchasingQuery, usePurchasingRuntime } from '../runtime.js';
import { useSupplierPage, type SupplierStanding } from '../supplier-page.js';
import { SupplierDialog } from './dialogs.js';
import { SupplierRefundDialog } from './payments.js';

/** Where a record from the supplier's page opens: its Belanja tab, beside the table. */
export type SupplierRecord =
  | { readonly kind: 'order'; readonly id: string }
  | { readonly kind: 'bill'; readonly id: string }
  | { readonly kind: 'return'; readonly id: string };

export interface SupplierStandingDialogProps {
  readonly supplierId: string;
  /** Back to the suppliers' list. */
  readonly onClose: () => void;
  readonly onOpenRecord: (record: SupplierRecord) => void;
  readonly onNewOrder: (supplierId: string) => void;
  /** The supplier was archived: off the list, so back to it with what happened. */
  readonly onArchived: (notice: string) => void;
}

export function SupplierStandingDialog({
  supplierId,
  onClose,
  onOpenRecord,
  onNewOrder,
  onArchived,
}: SupplierStandingDialogProps): React.JSX.Element {
  const [retry, setRetry] = useState(0);
  const { query, credit, today, payFirst } = useSupplierPage(supplierId, retry);
  const buys = buysParts(usePurchasingRuntime());
  const [task, setTask] = useState<'none' | 'edit' | 'refund'>('none');
  const done = useDoneNote();
  const standing = query.status === 'ready' ? query.data : null;
  const supplier = standing?.supplier ?? null;
  const testId = 'purchasing.desk.supplier';
  // The page is a screen of its own: opening it drops the toast the list beneath showed.
  useToastScope(task === 'none' ? `dialog:${testId}:${supplierId}` : null, { over: true });
  return (
    <>
      <Dialog
        open={task === 'none'}
        onRequestClose={onClose}
        title={supplier?.name ?? tp('purchasing.supplier.listTitle')}
        description={
          supplier === null
            ? undefined
            : wholeParts([
                supplier.phone === null ? null : formatPhone(supplier.phone),
                supplier.note,
              ]) || undefined
        }
        closeLabel={t('core.action.close')}
        size="md"
        testId={testId}
        footer={
          <>
            <Button
              label={t('core.action.edit')}
              onClick={() => setTask('edit')}
              disabled={supplier === null}
              data-testid={`${testId}.edit`}
            />
            {buys && supplier !== null && !supplier.archived ? (
              <Button
                label={tp('purchasing.supplierPage.newOrder')}
                variant={payFirst === null ? 'primary' : 'secondary'}
                icon={Plus}
                onClick={() => onNewOrder(supplierId)}
                data-testid={`${testId}.newOrder`}
              />
            ) : null}
            {/* The primary last, as every dialog's answers. */}
            {payFirst === null ? null : (
              <Button
                label={tp('purchasing.supplierPage.payOverdue')}
                variant="primary"
                onClick={() => onOpenRecord({ kind: 'bill', id: payFirst })}
                data-testid={`${testId}.payOverdue`}
              />
            )}
          </>
        }
      >
        <QueryPanel query={query} onRetry={() => setRetry((n) => n + 1)}>
          {(row) =>
            row === null ? (
              <p className="py-6 text-center text-body text-text-muted">
                {tp('purchasing.supplierPage.notFound')}
              </p>
            ) : (
              <div className="flex flex-col gap-5">
                {credit === null || credit <= 0 ? null : (
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-body text-text" data-testid={`${testId}.credit`}>
                      {tp('purchasing.refund.credit', { amount: formatMoney(credit) })}
                    </p>
                    <Button
                      label={tp('purchasing.refund.action')}
                      variant="secondary"
                      size="sm"
                      onClick={() => setTask('refund')}
                      data-testid={`${testId}.refund`}
                    />
                  </div>
                )}
                <Standing row={row} today={today} onOpen={onOpenRecord} testId={testId} />
              </div>
            )
          }
        </QueryPanel>
      </Dialog>
      {task === 'edit' && supplier !== null ? (
        <SupplierDialog
          supplier={supplier}
          onClose={() => setTask('none')}
          onDone={(_id, notice, archived) => {
            setTask('none');
            if (archived) onArchived(notice);
            else done.say(notice);
          }}
        />
      ) : null}
      {task === 'refund' && supplier !== null && credit !== null ? (
        <SupplierRefundDialog
          supplier={supplier}
          credit={credit}
          onClose={() => setTask('none')}
          onDone={() => {
            setTask('none');
            done.say(tp('purchasing.done.supplierRefunded'));
          }}
        />
      ) : null}
    </>
  );
}

function Standing({
  row,
  today,
  onOpen,
  testId,
}: {
  readonly row: SupplierStanding;
  readonly today: number;
  readonly onOpen: (record: SupplierRecord) => void;
  readonly testId: string;
}): React.JSX.Element {
  const bills = row.bills;
  if ((bills === null || bills.total === 0) && row.ordersTotal === 0 && row.returnsTotal === 0) {
    return (
      <p className="py-4 text-body text-text-muted" data-testid={`${testId}.nothing`}>
        {tp('purchasing.supplierPage.nothing')}
      </p>
    );
  }
  return (
    <>
      {bills === null || bills.total === 0 ? null : (
        <Block
          title={tp('purchasing.supplierPage.owed')}
          count={bills.total}
          shown={bills.rows.length}
          aside={bills.total > 1 ? formatMoney(bills.owed) : null}
          warning={
            bills.overdue === 0 || bills.total < 2
              ? null
              : tp('purchasing.supplierPage.overdue', { count: bills.overdue })
          }
          testId={`${testId}.bills`}
        >
          {bills.rows.map((bill) => {
            const lines = billRowLines(bill, notaText(bill), today);
            const chip = billChipIn(bill, today, 'unpaid');
            return (
              <RecordButton
                key={bill.id}
                title={bill.billNumber}
                chip={chip === null ? null : { label: tp(chip.key), ...chip }}
                lines={[lines.details, notaText(bill)]}
                amount={formatMoney(lines.amount)}
                onClick={() => onOpen({ kind: 'bill', id: bill.id })}
                testId={`${testId}.bill.${bill.id}`}
              />
            );
          })}
        </Block>
      )}
      {row.ordersTotal === 0 ? null : (
        <Block
          title={tp('purchasing.supplierPage.orders')}
          count={row.ordersTotal}
          shown={row.orders.length}
          testId={`${testId}.orders`}
        >
          {row.orders.map((order) => (
            <RecordButton
              key={order.id}
              title={order.orderNumber}
              chip={{ label: tp(`purchasing.stage.${order.stage}`), ...STAGE_CHIP[order.stage] }}
              lines={[
                wholeParts([
                  tp('purchasing.list.parts', { count: order.lineCount }),
                  formatDate(order.orderedAt ?? order.createdAt),
                ]),
              ]}
              onClick={() => onOpen({ kind: 'order', id: order.id })}
              testId={`${testId}.order.${order.id}`}
            />
          ))}
        </Block>
      )}
      {row.returnsTotal === 0 ? null : (
        <Block
          title={tp('purchasing.supplierPage.returns')}
          count={row.returnsTotal}
          shown={row.returns.length}
          testId={`${testId}.returns`}
        >
          {row.returns.map((ret) => (
            <RecordButton
              key={ret.id}
              title={ret.returnNumber}
              chip={{ label: tp(returnChip(ret).key), ...returnChip(ret) }}
              lines={[
                wholeParts([
                  returnProgress(ret),
                  tp('purchasing.return.sent', { date: formatDate(ret.sentAt) }),
                ]),
              ]}
              onClick={() => onOpen({ kind: 'return', id: ret.id })}
              testId={`${testId}.return.${ret.id}`}
            />
          ))}
        </Block>
      )}
    </>
  );
}

function Block({
  title,
  count,
  shown,
  aside = null,
  warning = null,
  testId,
  children,
}: {
  readonly title: string;
  readonly count: number;
  readonly shown: number;
  /** The section's total, at the end of its heading. */
  readonly aside?: string | null;
  readonly warning?: string | null;
  readonly testId: string;
  readonly children: React.ReactNode;
}): React.JSX.Element {
  return (
    <section data-testid={testId}>
      <div className="flex items-baseline justify-between gap-3 border-b border-border pb-1">
        <h3 className="text-body font-semibold text-text">
          {title} <span className="font-normal text-text-muted">{count}</span>
        </h3>
        {aside === null ? null : (
          <span
            className="text-body font-semibold tabular-nums text-text"
            data-testid={`${testId}.total`}
          >
            {aside}
          </span>
        )}
      </div>
      {warning === null ? null : <p className="mt-1 text-small text-warning">{warning}</p>}
      <ul className="divide-y divide-border">{children}</ul>
      {count > shown ? (
        <p className="mt-1 text-small text-text-muted">
          {tp('purchasing.supplierPage.more', { count: count - shown })}
        </p>
      ) : null}
    </section>
  );
}

function RecordButton({
  title,
  chip = null,
  lines,
  amount = null,
  onClick,
  testId,
}: {
  readonly title: string;
  readonly chip?: {
    readonly label: string;
    readonly icon: keyof typeof STAGE_ICON;
    readonly tone: 'neutral' | 'warning' | 'success' | 'danger';
  } | null;
  readonly lines: readonly (string | null)[];
  readonly amount?: string | null;
  readonly onClick: () => void;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <li>
      <button
        type="button"
        onClick={onClick}
        className="-mx-2 flex w-[calc(100%+1rem)] cursor-pointer items-center gap-3 rounded-md px-2 py-2.5 text-left hover:bg-surface-alt focus-visible:bg-surface-alt focus-visible:outline-none"
        data-testid={testId}
      >
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-body font-semibold text-text">
            {title}
            {chip === null ? null : (
              <Chip label={chip.label} icon={STAGE_ICON[chip.icon]} tone={chip.tone} />
            )}
          </span>
          {lines
            .filter((line): line is string => line !== null && line !== '')
            .map((line) => (
              <span key={line} className="block text-small text-text-muted">
                {line}
              </span>
            ))}
        </span>
        {amount === null ? null : (
          <span className="shrink-0 text-body font-semibold tabular-nums text-text">{amount}</span>
        )}
      </button>
    </li>
  );
}

type SupplierView = 'active' | 'archived';

/** The business's suppliers, the same for every store: open one to change it, or add one. */
export function SuppliersDialog({
  openSupplierId,
  onClose,
  onOpenRecord,
  onNewOrder,
}: {
  /** The supplier whose page opens first. */
  readonly openSupplierId?: string | undefined;
  readonly onClose: () => void;
  /** A record from a supplier's page, to open beside the Belanja table. */
  readonly onOpenRecord: (record: SupplierRecord) => void;
  readonly onNewOrder: (supplierId: string) => void;
}): React.JSX.Element {
  const [view, setView] = useState<SupplierView>('active');
  const [editing, setEditing] = useState<'new' | null>(null);
  const [opened, setOpened] = useState<string | null>(openSupplierId ?? null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const done = useDoneNote();
  const testId = 'purchasing.desk.suppliers';
  const query = usePurchasingQuery(
    async (rt) =>
      (
        await rt.query('listSuppliers', { text: '', includeArchived: view === 'archived' })
      ).rows.filter((row) => row.archived === (view === 'archived')),
    `desk.suppliers:${view}:${String(reloadNonce)}`,
  );
  return (
    <>
      <Dialog
        open={editing === null && opened === null}
        onRequestClose={onClose}
        title={tp('purchasing.supplier.listTitle')}
        description={tp('purchasing.desk.suppliersHint')}
        closeLabel={t('core.action.close')}
        size="md"
        testId={testId}
        footer={
          <>
            <Button label={t('core.action.close')} onClick={onClose} />
            <Button
              label={tp('purchasing.supplier.add')}
              variant="primary"
              icon={Plus}
              onClick={() => setEditing('new')}
              data-testid={`${testId}.add`}
            />
          </>
        }
      >
        <Tabs<SupplierView>
          items={[
            { value: 'active', label: tp('purchasing.supplier.active') },
            { value: 'archived', label: tp('purchasing.supplier.archived') },
          ]}
          value={view}
          onChange={setView}
          label={tp('purchasing.supplier.listTitle')}
          testId={`${testId}.views`}
        />
        <div className="mt-2 min-h-40">
          <QueryPanel query={query} onRetry={() => setReloadNonce((n) => n + 1)}>
            {(rows) =>
              rows.length === 0 ? (
                <p className="py-6 text-center text-body text-text-muted">
                  {tp(
                    view === 'active'
                      ? 'purchasing.supplier.empty'
                      : 'purchasing.supplier.noArchived',
                  )}
                </p>
              ) : (
                <ul>
                  {rows.map((row) => (
                    <li key={row.id}>
                      <button
                        type="button"
                        onClick={() => setOpened(row.id)}
                        className="flex w-full cursor-pointer items-center gap-3 border-b border-border px-1 py-3 text-left last:border-b-0 hover:bg-surface-alt focus-visible:bg-surface-alt focus-visible:outline-none"
                        data-testid={`${testId}.row.${row.id}`}
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block text-body font-semibold text-text">
                            {row.name}
                          </span>
                          {row.phone === null && row.note === null ? null : (
                            <span className="block text-small text-text-muted">
                              {[row.phone === null ? null : formatPhone(row.phone), row.note]
                                .filter((part) => part !== null)
                                .join(' · ')}
                            </span>
                          )}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )
            }
          </QueryPanel>
        </div>
      </Dialog>
      {opened === null ? null : (
        <SupplierStandingDialog
          supplierId={opened}
          onClose={() => setOpened(null)}
          onOpenRecord={onOpenRecord}
          onNewOrder={onNewOrder}
          onArchived={(notice) => {
            setOpened(null);
            done.say(notice);
          }}
        />
      )}
      {editing === null ? null : (
        <SupplierDialog
          onClose={() => setEditing(null)}
          onDone={(_supplierId, notice) => {
            setEditing(null);
            done.say(notice);
          }}
        />
      )}
    </>
  );
}
