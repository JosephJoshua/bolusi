// Belanja's Supplier tab on the counter PC, and one supplier opened from it: what this store still has running
// with them (bills left to pay, orders with parts to come, returns with parts still there) and its
// credit. A record opens beside the Belanja table; "Pesan barang" starts an order to them.
import { formatDay, formatDayInText, formatMoney, formatPhone, t } from '@bolusi/i18n';
import {
  Button,
  Chip,
  Dialog,
  OverflowText,
  Segmented,
  StatePanel,
  type ColumnDef,
} from '@bolusi/ui-web';
import { Plus, Store } from 'lucide-react';
import { useMemo, useState } from 'react';

import { QueryPanel } from '../../screen-kit/desktop/index.js';
import { TableFrame } from '../../screen-kit/desktop/table.js';
import { useShopSynonyms } from '../../screen-kit/shop-words.js';
import { changeView, viewRows, type RowsHow, type TableView } from '../../screen-kit/table-view.js';
import type { SupplierRow } from '../queries.js';
import { useDoneNote, useToastScope } from '../../screen-kit/index.js';
import { notaText } from '../bills/bill-form.js';
import { buysParts } from '../constants.js';
import { tp } from '../i18n.js';
import { billChipIn, billRowLines } from '../payments/pay-form.js';
import { wholeParts } from '../../shared/whole-parts.js';
import { orderChip } from '../order-form.js';
import { CHIP_ICON } from '../../screen-kit/desktop/chip-icon.js';
import { returnChip, returnProgress } from '../returns/return-form.js';
import { usePurchasingQuery, usePurchasingRuntime } from '../runtime.js';
import { useSupplierPage, type SupplierStanding } from '../supplier-page.js';
import { SupplierDialog } from './dialogs.js';
import { ConsignmentPayDialog, SupplierRefundDialog, VoidPaymentDialog } from './payments.js';
import { PaymentLines } from './PaymentLines.js';
import {
  ConsignmentBlock,
  ConsignmentReportDialog,
  ConsignmentVisitDialog,
  type ConsignmentTask,
} from './consignment.js';
import { hasConsignment, useSupplierConsignment } from '../consignment-page.js';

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
  const [task, setTask] = useState<'none' | 'edit' | 'refund' | ConsignmentTask>('none');
  const titip = useSupplierConsignment(supplierId, 'lastPayment', retry);
  const consignment = titip.query.status === 'ready' ? titip.query.data : null;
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
                supplier.warrantyDays === null
                  ? null
                  : tp('purchasing.supplier.warrantyDays', { count: supplier.warrantyDays }),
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
                <ConsignmentBlock
                  consignment={consignment}
                  canMove={titip.canMove && !row.supplier.archived}
                  canPay={titip.canPay}
                  onTask={setTask}
                  testId={`${testId}.consignment`}
                />
                <Standing
                  row={row}
                  quiet={hasConsignment(consignment)}
                  today={today}
                  onOpen={onOpenRecord}
                  testId={testId}
                />
                {row.refunds.length === 0 ? null : (
                  <section data-testid={`${testId}.refunds`}>
                    <h3 className="border-b border-border pb-1 text-body font-semibold text-text">
                      {tp('purchasing.refund.received')}
                    </h3>
                    <PaymentLines rows={row.refunds} onVoid={null} testId={`${testId}.refund`} />
                  </section>
                )}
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
      {typeof task === 'object' && supplier !== null ? (
        task.kind === 'report' ? (
          <ConsignmentReportDialog
            supplier={supplier}
            onClose={() => setTask('none')}
            onSaid={(message) => done.say(message)}
          />
        ) : task.kind === 'voidPayment' ? (
          <VoidPaymentDialog
            payee={supplier.name}
            bill={null}
            payment={task.payment}
            onClose={() => setTask('none')}
            onDone={() => {
              setTask('none');
              setRetry((n) => n + 1);
              done.say(tp('purchasing.done.paymentVoided'));
            }}
          />
        ) : task.kind === 'pay' ? (
          <ConsignmentPayDialog
            supplier={supplier}
            owed={task.owed}
            onClose={() => setTask('none')}
            onDone={() => {
              setTask('none');
              setRetry((n) => n + 1);
              done.say(tp('purchasing.consignment.paid'));
            }}
          />
        ) : (
          <ConsignmentVisitDialog
            supplier={supplier}
            direction={task.direction}
            items={task.items}
            onClose={() => setTask('none')}
            onDone={() => {
              setTask('none');
              setRetry((n) => n + 1);
              done.say(
                tp(
                  task.direction === 'in'
                    ? 'purchasing.consignment.received'
                    : 'purchasing.consignment.takenBack',
                ),
              );
            }}
          />
        )
      ) : null}
    </>
  );
}

function Standing({
  row,
  quiet,
  today,
  onOpen,
  testId,
}: {
  readonly row: SupplierStanding;
  /** The page already shows Titip jual, so "nothing running" is not said. */
  readonly quiet: boolean;
  readonly today: number;
  readonly onOpen: (record: SupplierRecord) => void;
  readonly testId: string;
}): React.JSX.Element | null {
  const bills = row.bills;
  if ((bills === null || bills.total === 0) && row.ordersTotal === 0 && row.returnsTotal === 0) {
    return quiet ? null : (
      <p className="py-4 text-body text-text-muted" data-testid={`${testId}.nothing`}>
        {tp(
          bills === null
            ? 'purchasing.supplierPage.nothingNoBills'
            : 'purchasing.supplierPage.nothing',
        )}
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
              chip={orderChip(order)}
              lines={[
                wholeParts([
                  tp('purchasing.list.parts', { count: order.lineCount }),
                  formatDay(order.orderedAt ?? order.createdAt),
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
                  tp('purchasing.return.sent', { date: formatDayInText(ret.sentAt) }),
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
    readonly icon: keyof typeof CHIP_ICON;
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
              <Chip label={chip.label} icon={CHIP_ICON[chip.icon]} tone={chip.tone} />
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

/** The suppliers' table: the active ones, or those archived, searched from the page's header. */
export interface SupplierFacets {
  readonly archived: boolean;
}

export const NO_SUPPLIER_FACETS: SupplierFacets = { archived: false };

export type SuppliersView = TableView<SupplierFacets>;

/**
 * The business's suppliers, the same for every store, as Belanja's Supplier tab: open one for
 * what this store still has running with them; the page's header adds one.
 */
export function SuppliersPanel({
  view,
  onViewChange,
  openSupplierId,
  onOpenRecord,
  onNewOrder,
  label,
}: {
  readonly view: SuppliersView;
  readonly onViewChange: (view: SuppliersView) => void;
  /** The supplier whose page opens first (from the search across places). */
  readonly openSupplierId?: string | undefined;
  /** A record from a supplier's page, to open beside its Belanja table. */
  readonly onOpenRecord: (record: SupplierRecord) => void;
  readonly onNewOrder: (supplierId: string) => void;
  readonly label: string;
}): React.JSX.Element {
  const archived = view.facets.archived;
  const [opened, setOpened] = useState<string | null>(openSupplierId ?? null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const done = useDoneNote();
  const synonyms = useShopSynonyms();
  const testId = 'purchasing.desk.suppliers';
  const query = usePurchasingQuery(
    async (rt) =>
      (await rt.query('listSuppliers', { text: '', includeArchived: archived })).rows.filter(
        (row) => row.archived === archived,
      ),
    `desk.suppliers:${String(archived)}:${String(reloadNonce)}`,
  );
  const columns = useMemo(supplierColumns, []);
  const shown = useMemo(
    () => viewRows(query.status === 'ready' ? query.data : [], view, SUPPLIER_ROWS, synonyms),
    [query, view, synonyms],
  );
  return (
    <>
      <TableFrame
        key="suppliers"
        lead={
          <Segmented<'active' | 'archived'>
            label={label}
            size="sm"
            keepWidth
            options={[
              { value: 'active', label: tp('purchasing.supplier.active') },
              { value: 'archived', label: tp('purchasing.supplier.archived') },
            ]}
            value={archived ? 'archived' : 'active'}
            onChange={(next) =>
              onViewChange(changeView(view, { facets: { archived: next === 'archived' } }))
            }
            testId={`${testId}.views`}
          />
        }
        view={view}
        onViewChange={onViewChange}
        rows={shown.rows}
        total={query.status === 'ready' ? shown.total : null}
        loading={query.status === 'loading'}
        columns={columns}
        lockedColumns={['name']}
        getRowId={(row) => row.id}
        filtered={false}
        download={null}
        onResetFilters={() => onViewChange(changeView(view, { facets: NO_SUPPLIER_FACETS }))}
        selectedId={opened}
        onSelect={(row) => setOpened(row.id)}
        empty={
          <StatePanel
            icon={Store}
            title={tp(archived ? 'purchasing.supplier.noArchived' : 'purchasing.supplier.empty')}
          />
        }
        problem={
          query.status === 'unauthorized' || query.status === 'error' ? (
            <QueryPanel query={query} onRetry={() => setReloadNonce((n) => n + 1)}>
              {() => null}
            </QueryPanel>
          ) : undefined
        }
        label={label}
        testId={testId}
      />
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
    </>
  );
}

const SUPPLIER_ROWS: RowsHow<SupplierRow, SupplierFacets> = {
  id: (row) => row.id,
  document: (row) => ({
    text: [row.name, row.note ?? ''],
    numbers: row.phone === null ? [] : [row.phone],
  }),
  value: (row, column) => (column === 'phone' ? (row.phone ?? '') : row.name),
};

function supplierColumns(): ColumnDef<SupplierRow, unknown>[] {
  return [
    {
      id: 'name',
      accessorFn: (row) => row.name,
      header: tp('purchasing.supplier.name'),
      meta: { track: 'minmax(180px, 2fr)' },
      cell: ({ row: { original: row } }) => (
        // A supplier's whole name ("CV Maju Jaya Elektronik Papua") wraps once before it is cut.
        <OverflowText text={row.name} lines={2} className="text-body font-semibold text-text" />
      ),
    },
    {
      id: 'phone',
      accessorFn: (row) => row.phone ?? '',
      header: tp('purchasing.supplier.phone'),
      meta: { track: 'minmax(160px, 1fr)' },
      cell: ({ row: { original: row } }) => (
        <span className="tabular whitespace-nowrap text-body text-text">
          {row.phone === null ? '–' : formatPhone(row.phone)}
        </span>
      ),
    },
    {
      id: 'note',
      accessorFn: (row) => row.note ?? '',
      header: tp('purchasing.supplier.note'),
      enableSorting: false,
      meta: { track: 'minmax(200px, 3fr)' },
      cell: ({ row: { original: row } }) =>
        row.note === null ? (
          <span className="text-body text-text-muted">–</span>
        ) : (
          <OverflowText text={row.note} className="text-body text-text-muted" />
        ),
    },
  ];
}
