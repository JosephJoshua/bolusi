// Supplier bills on the counter PC, for whoever reads them: the bill open beside the Tagihan list,
// an order's bills in its pane, and the dialogs that record, correct or void one. The form's state
// and checks are the phone's (`bills/bill-form`).
import { formatDay, formatDayInText, formatDayTimeInText, formatMoney, t } from '@bolusi/i18n';
import {
  Banner,
  Button,
  Chip,
  IconButton,
  Section,
  StatePanel,
  TextArea,
  TextField,
  OverflowText,
  Segmented,
  type ColumnDef,
  RecordNumber,
} from '@bolusi/ui-web';
import { Ban, Check, Clock, SearchX, TriangleAlert, X } from 'lucide-react';
import { useState } from 'react';

import { useDoneNote } from '../../screen-kit/index.js';
import { DayField } from '../../screen-kit/desktop/day-field.js';
import { QueryPanel, TaskDialog } from '../../screen-kit/desktop/index.js';
import { PickList } from '../../screen-kit/desktop/pick-list.js';
import { QtyField } from '../../inventory/desktop/fields.js';
import { groupedRupiah, acceptsRupiahText } from '../../shared/rupiah.js';
import { useSaveBill, useVoidBill } from '../actions.js';
import {
  MAX_BILL_CHARGES,
  MAX_LINE_QTY,
  MAX_PURCHASING_NOTE,
  MAX_SUPPLIER_REF,
  MAX_UNIT_PRICE,
  PURCHASING_PERMISSION,
} from '../constants.js';
import { tp, type PurchasingKey } from '../i18n.js';
import { supplierOptions } from '../order-form.js';
import {
  BILL_TERMS,
  addBillLine,
  billDraftChanged,
  billDraftOf,
  billCheckKey,
  billLineHint,
  billLinePiecesText,
  billLineQtyLabel,
  billLinePriceLabel,
  billLineText,
  billLineUnits,
  draftTotal,
  dueText,
  linePrice,
  notaText,
  removeBillLine,
  setBillLine,
  setBillLineUnit,
  type BillDraft,
  type BilledDay,
} from '../bills/bill-form.js';
import type { BillDetailRow, BillRow } from '../bills/queries.js';
import type { OrderDetailRow } from '../queries.js';
import { usePurchasingQuery, usePurchasingRuntime } from '../runtime.js';
import { PartSearch } from '../../inventory/desktop/PartSearch.js';
import { discardCopy } from './dialogs.js';
import { dayStart } from '../../money/kas.js';
import { billChip, billStanding } from '../payments/pay-form.js';

const BILL_CHIP_ICON = {
  pending: Clock,
  check: Check,
  warning: TriangleAlert,
  remove: Ban,
} as const;
import type { PaymentRow } from '../payments/queries.js';
import { PayDialog, PaymentsSection, VoidPaymentDialog } from './payments.js';

// ── the Tagihan list ───────────────────────────────────────────────────────────────────────────

/** The Tagihan table's columns; `today` is the start of the day a due date has passed before. */
export function billColumns(today: number): ColumnDef<BillRow, unknown>[] {
  return [
    {
      id: 'supplier',
      accessorFn: (row) => row.supplierName,
      header: tp('purchasing.bill.col.supplier'),
      meta: { track: 'minmax(160px, 3fr)' },
      cell: ({ row: { original: row } }) => (
        <span className="flex min-w-0 flex-col">
          {/* One line each: a table row keeps its height, so a long one ends in "…" with a tooltip. */}
          <OverflowText text={row.supplierName} className="text-body font-semibold text-text" />
          <OverflowText text={notaText(row)} className="tabular text-small text-text-muted" />
        </span>
      ),
    },
    {
      id: 'bill',
      accessorFn: (row) => row.billNumber,
      header: tp('purchasing.bill.col.bill'),
      meta: { track: 'minmax(150px, 1fr)' },
      cell: ({ row: { original: row } }) => (
        <span className="flex min-w-0 flex-col">
          <RecordNumber value={row.billNumber} />
          {row.orderNumber === null ? null : (
            <span className="text-small text-text-muted">{row.orderNumber}</span>
          )}
        </span>
      ),
    },
    {
      id: 'due',
      accessorFn: (row) => row.dueOn,
      header: tp('purchasing.bill.col.due'),
      meta: { track: 'minmax(140px, 1fr)', fold: 2 },
      cell: ({ row: { original: row } }) => {
        if (row.status === 'void') {
          return <Chip label={tp('purchasing.bill.statusVoid')} icon={Ban} tone="neutral" />;
        }
        const late = billStanding(row, today).late !== null;
        // Late reads by its icon and words too, never by colour alone.
        return late ? (
          <span
            className="tabular inline-flex items-center gap-1 whitespace-nowrap text-body font-semibold text-warning"
            title={tp('purchasing.bill.statusLate')}
          >
            <TriangleAlert size={16} role="img" aria-label={tp('purchasing.bill.statusLate')} />
            {formatDay(row.dueOn!)}
          </span>
        ) : (
          <span className="tabular whitespace-nowrap text-body text-text">
            {row.dueOn === null ? tp('purchasing.bill.noDue') : formatDay(row.dueOn)}
          </span>
        );
      },
    },
    {
      id: 'total',
      accessorFn: (row) => row.total,
      header: tp('purchasing.bill.col.total'),
      meta: { track: 'minmax(140px, auto)', align: 'end', fold: 1 },
      cell: ({ row: { original: row } }) => (
        <span
          className={
            row.status === 'void'
              ? 'tabular whitespace-nowrap text-body text-text-muted line-through'
              : 'tabular whitespace-nowrap text-body font-semibold text-text'
          }
        >
          {formatMoney(row.total)}
        </span>
      ),
    },
    {
      id: 'balance',
      accessorFn: (row) => row.balance,
      header: tp('purchasing.bill.col.balance'),
      // Kept at every width: what is owed, or that it is paid.
      meta: { track: 'minmax(140px, auto)', align: 'end' },
      cell: ({ row: { original: row } }) =>
        row.status === 'void' ? null : row.balance === 0 ? (
          <Chip label={tp('purchasing.bill.settled')} icon={Check} tone="success" />
        ) : (
          <span className="tabular whitespace-nowrap text-body font-semibold text-text">
            {formatMoney(row.balance)}
          </span>
        ),
    },
  ];
}

// ── one bill beside the list ───────────────────────────────────────────────────────────────────

export interface BillPaneProps {
  readonly billId: string;
  readonly onClose: () => void;
  readonly notice: PurchasingKey | null;
  readonly onClearNotice: () => void;
}

export function BillPane({
  billId,
  onClose,
  notice,
  onClearNotice,
}: BillPaneProps): React.JSX.Element {
  const [reloadNonce, setReloadNonce] = useState(0);
  const [task, setTask] = useState<
    | { readonly kind: 'none' | 'edit' | 'void' | 'pay' }
    | { readonly kind: 'voidPayment'; readonly payment: PaymentRow }
  >({ kind: 'none' });
  const runtime = usePurchasingRuntime();
  const pays = runtime.hasPermission(PURCHASING_PERMISSION.paySuppliers);
  const { note: done, say: setDone } = useDoneNote<PurchasingKey>((key) => tp(key));
  const query = usePurchasingQuery(
    async (rt) => (await rt.query('getBill', { billId })).rows[0],
    `desk.bill:${billId}:${String(reloadNonce)}`,
  );
  const bill = query.status === 'ready' ? query.data : undefined;
  const shown = done ?? notice;
  const testId = 'purchasing.desk.bill';
  const say = (key: PurchasingKey | null): void => {
    onClearNotice();
    setDone(key);
  };

  return (
    <section
      aria-label={bill?.billNumber ?? tp('purchasing.bill.tab')}
      data-testid={testId}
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
              <header className="flex flex-col gap-4 border-b border-border px-6 pb-4 pt-4">
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <h2 className="text-title font-bold text-text">{row.supplierName}</h2>
                    <p>
                      <RecordNumber value={row.billNumber} muted testId={`${testId}.number`} />
                    </p>
                    {row.status === 'open' && row.balance > 0 ? (
                      <p
                        className="tabular mt-2 text-title font-bold text-text"
                        data-testid={`${testId}.headBalance`}
                      >
                        {tp('purchasing.bill.balanceDue', { amount: formatMoney(row.balance) })}
                      </p>
                    ) : null}
                  </div>
                  <IconButton
                    icon={X}
                    label={tp('purchasing.desk.close')}
                    className="-mr-2 shrink-0"
                    onClick={onClose}
                    data-testid={`${testId}.close`}
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <BillStatus bill={row} />
                    {row.status === 'open' ? (
                      <span className="text-small text-text-muted" data-testid={`${testId}.due`}>
                        {dueText(row)}
                      </span>
                    ) : null}
                  </div>
                  {row.status === 'open' ? (
                    <div className="flex flex-wrap gap-2">
                      {/* A nota from before Bolusi is cancelled and entered again, never edited. */}
                      {row.balance > 0 && !row.opening ? (
                        <Button
                          label={tp('purchasing.action.edit')}
                          onClick={() => {
                            say(null);
                            setTask({ kind: 'edit' });
                          }}
                          data-testid={`${testId}.edit`}
                        />
                      ) : null}
                      {pays && row.balance > 0 ? (
                        <Button
                          label={tp('purchasing.pay.action')}
                          variant="primary"
                          onClick={() => {
                            say(null);
                            setTask({ kind: 'pay' });
                          }}
                          data-testid={`${testId}.pay`}
                        />
                      ) : null}
                    </div>
                  ) : null}
                </div>
              </header>
              <div className="min-h-0 flex-1 overflow-y-auto">
                <div className="flex flex-col gap-8 px-6 pb-10 pt-4">
                  {shown === null ? null : (
                    <Banner
                      tone="success"
                      message={tp(shown)}
                      onDismiss={() => say(null)}
                      dismissLabel={t('core.action.close')}
                    />
                  )}
                  <BillBody bill={row} testId={testId} />
                  <PaymentsSection
                    bill={row}
                    mayCancel={pays && row.status === 'open'}
                    onCancel={(payment) => {
                      say(null);
                      setTask({ kind: 'voidPayment', payment });
                    }}
                    testId={testId}
                  />
                  {row.status === 'open' && row.supplierCredit > 0 ? (
                    <p className="text-body text-text-muted" data-testid={`${testId}.credit`}>
                      {tp('purchasing.bill.credit', { amount: formatMoney(row.supplierCredit) })}
                    </p>
                  ) : null}
                  {row.status !== 'open' && row.payments.some((p) => p.voidedAt === null) ? (
                    <p className="text-body text-text-muted" data-testid={`${testId}.paidToCredit`}>
                      {tp('purchasing.bill.paidToCredit')}
                    </p>
                  ) : null}
                  {row.status === 'open' ? (
                    // Apart and centred at the end, as every pane's final moves.
                    <div className="flex flex-col items-center gap-1 pt-4">
                      {/* A paid bill is finished: correcting it waits down here. */}
                      {row.balance === 0 && !row.opening ? (
                        <Button
                          label={tp('purchasing.bill.editTitle')}
                          variant="text"
                          onClick={() => {
                            say(null);
                            setTask({ kind: 'edit' });
                          }}
                          data-testid={`${testId}.edit`}
                        />
                      ) : null}
                      <Button
                        label={tp('purchasing.bill.voidAction')}
                        variant="dangerText"
                        onClick={() => setTask({ kind: 'void' })}
                        data-testid={`${testId}.void`}
                      />
                    </div>
                  ) : null}
                </div>
              </div>
            </>
          )
        }
      </QueryPanel>
      {bill === undefined ? null : task.kind === 'edit' ? (
        <BillDialog
          bill={bill}
          start={null}
          onClose={() => setTask({ kind: 'none' })}
          onDone={() => {
            setTask({ kind: 'none' });
            setDone('purchasing.done.billSaved');
          }}
        />
      ) : task.kind === 'void' ? (
        <VoidBillDialog
          bill={bill}
          onClose={() => setTask({ kind: 'none' })}
          onDone={() => {
            setTask({ kind: 'none' });
            setDone('purchasing.done.billVoided');
          }}
        />
      ) : task.kind === 'pay' ? (
        <PayDialog
          bill={bill}
          onClose={() => setTask({ kind: 'none' })}
          onDone={() => {
            setTask({ kind: 'none' });
            setDone('purchasing.done.paid');
          }}
        />
      ) : task.kind === 'voidPayment' ? (
        <VoidPaymentDialog
          bill={bill}
          payment={task.payment}
          onClose={() => setTask({ kind: 'none' })}
          onDone={() => {
            setTask({ kind: 'none' });
            setDone('purchasing.done.paymentVoided');
          }}
        />
      ) : null}
    </section>
  );
}

/** A bill's nota, parts with their checks, totals and history: the pane's body. */
function BillBody({
  bill,
  testId,
}: {
  readonly bill: BillDetailRow;
  readonly testId: string;
}): React.JSX.Element {
  const open = bill.status === 'open';
  const hints = bill.lines.map(billLineHint);
  const check = open ? billCheckKey(bill.lines) : null;
  return (
    <>
      {check === null ? null : (
        <div data-testid={`${testId}.check`}>
          <Banner tone="warning" message={tp(check)} />
        </div>
      )}
      <div className="flex flex-col gap-1">
        <p className="text-body text-text">{notaText(bill)}</p>
        {bill.orderNumber === null ? null : (
          <p className="tabular text-body text-text-muted">
            {tp('purchasing.bill.order', { number: bill.orderNumber })}
          </p>
        )}
        {bill.note === null ? null : (
          <p className="text-body text-text">
            {tp('purchasing.bill.noteLine', { note: bill.note })}
          </p>
        )}
        {open ? null : (
          <div data-testid={`${testId}.voided`}>
            {bill.voidReason === null ? null : (
              <p className="text-body text-text">{bill.voidReason}</p>
            )}
            {bill.voidedAt === null ? null : (
              <p className="text-small text-text-muted">
                {bill.voidedByName === null
                  ? tp('purchasing.bill.voided', { date: formatDayTimeInText(bill.voidedAt) })
                  : tp('purchasing.bill.voidedBy', {
                      name: bill.voidedByName,
                      date: formatDayTimeInText(bill.voidedAt),
                    })}
              </p>
            )}
          </div>
        )}
      </div>
      <Section title={tp('purchasing.bill.lines')} testId={`${testId}.lines`}>
        <ul>
          {bill.lines.map((line, i) => (
            <li
              key={line.itemId}
              className="flex items-baseline gap-4 border-b border-border py-2"
              data-testid={`${testId}.line.${line.itemId}`}
            >
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="text-body text-text">{line.name}</span>
                <span className="tabular text-small text-text-muted">{billLineText(line)}</span>
                {hints[i] === null ? null : (
                  <span className="text-small font-semibold text-warning">{hints[i]}</span>
                )}
              </span>
              <span className="tabular shrink-0 text-body text-text">
                {formatMoney(line.amount)}
              </span>
            </li>
          ))}
        </ul>
        <dl className="mt-2 flex flex-col gap-1">
          {(bill.charges === 0 && bill.discount === 0) || bill.lines.length < 2 ? null : (
            <TotalLine
              label={tp('purchasing.bill.subtotal')}
              value={bill.total - bill.charges + bill.discount}
            />
          )}
          {bill.charges === 0 ? null : (
            <TotalLine
              label={tp(bill.opening ? 'purchasing.bill.openingAmount' : 'purchasing.bill.charges')}
              value={bill.charges}
            />
          )}
          {bill.discount === 0 ? null : (
            <TotalLine label={tp('purchasing.bill.discount')} value={-bill.discount} />
          )}
          {/* The total gets the line above it, as on the phone. */}
          <div className="mt-1 border-t border-border pt-2">
            <TotalLine
              label={tp('purchasing.bill.total')}
              value={bill.total}
              strong
              struck={!open}
              testId={`${testId}.total`}
            />
          </div>
          {open && bill.paid > 0 ? (
            <>
              <TotalLine
                label={tp('purchasing.bill.paid')}
                value={bill.paid}
                testId={`${testId}.paid`}
              />
              <TotalLine
                label={tp('purchasing.bill.balance')}
                value={bill.balance}
                strong
                testId={`${testId}.balance`}
              />
            </>
          ) : null}
        </dl>
      </Section>
      <p className="text-small text-text-muted">
        {bill.createdByName === null
          ? tp('purchasing.bill.recordedAt', { date: formatDayInText(bill.createdAt) })
          : tp('purchasing.bill.recorded', {
              name: bill.createdByName,
              date: formatDayInText(bill.createdAt),
            })}
      </p>
    </>
  );
}

/** Where the bill stands, as a chip with its icon: every bill has one. */
function BillStatus({ bill }: { readonly bill: BillDetailRow }): React.JSX.Element {
  const chip = billChip(bill, dayStart(Date.now()));
  return <Chip label={tp(chip.key)} icon={BILL_CHIP_ICON[chip.icon]} tone={chip.tone} />;
}

function TotalLine({
  label,
  value,
  strong = false,
  struck = false,
  testId,
}: {
  readonly label: string;
  readonly value: number;
  readonly strong?: boolean;
  readonly struck?: boolean;
  readonly testId?: string;
}): React.JSX.Element {
  return (
    <div className="flex items-baseline justify-between gap-4" data-testid={testId}>
      <dt className={strong ? 'text-body font-semibold text-text' : 'text-body text-text-muted'}>
        {label}
      </dt>
      <dd
        className={[
          'tabular whitespace-nowrap text-body',
          strong ? 'font-semibold text-text' : 'text-text-muted',
          struck ? 'text-text-muted line-through' : '',
        ].join(' ')}
      >
        {formatMoney(value)}
      </dd>
    </div>
  );
}

// ── an order's bills, in its pane ──────────────────────────────────────────────────────────────

export function OrderBillsSection({
  order,
  onNewBill,
  onOpenBill,
  testId,
}: {
  readonly order: OrderDetailRow;
  readonly onNewBill: () => void;
  readonly onOpenBill: (billId: string) => void;
  readonly testId: string;
}): React.JSX.Element {
  const [reloadNonce, setReloadNonce] = useState(0);
  const query = usePurchasingQuery(
    async (rt) =>
      (await rt.query('listBills', { filter: 'open', orderId: order.id, limit: 100, offset: 0 }))
        .rows,
    `desk.orderBills:${order.id}:${String(reloadNonce)}`,
  );
  return (
    <Section
      title={tp('purchasing.bill.orderBills')}
      action={
        <Button
          label={tp('purchasing.bill.new')}
          variant="text"
          size="sm"
          edge="end"
          className="-my-1"
          onClick={onNewBill}
          data-testid={`${testId}.new`}
        />
      }
      testId={testId}
    >
      <QueryPanel query={query} onRetry={() => setReloadNonce((n) => n + 1)}>
        {(rows) =>
          rows.length === 0 ? (
            <p className="text-body text-text-muted">{tp('purchasing.bill.orderNoBills')}</p>
          ) : (
            <ul>
              {rows.map((row) => (
                <li key={row.id} className="border-b border-border last:border-b-0">
                  <button
                    type="button"
                    onClick={() => onOpenBill(row.id)}
                    className="-mx-2 flex w-[calc(100%+1rem)] cursor-pointer items-baseline gap-4 px-2 py-2 text-left hover:bg-surface-alt focus-visible:bg-surface-alt focus-visible:outline-none"
                    data-testid={`${testId}.row.${row.id}`}
                  >
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="text-body text-text">
                        {row.billNumber} · {notaText(row)}
                      </span>
                      <span className="text-small text-text-muted">{dueText(row)}</span>
                    </span>
                    <span className="tabular shrink-0 text-body font-semibold text-text">
                      {formatMoney(row.total)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )
        }
      </QueryPanel>
    </Section>
  );
}

// ── the dialogs ────────────────────────────────────────────────────────────────────────────────

/** Rupiah typed as digits and shown grouped; a keystroke past `max` is not taken. */
export function PriceField({
  label,
  value,
  onChange,
  max,
  hint,
  testId,
}: {
  readonly label: string;
  readonly value: string;
  readonly onChange: (text: string) => void;
  readonly max: number;
  /** Said under the field ("Sisa Rp 540.000"). */
  readonly hint?: string | undefined;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <TextField
      label={label}
      hint={hint}
      prefix={tp('purchasing.desk.currency')}
      inputMode="numeric"
      selectOnFocus
      inputClassName="tabular text-right"
      value={value}
      onChange={(event) => {
        const text = event.target.value;
        if (acceptsRupiahText(text, max)) onChange(groupedRupiah(text));
      }}
      data-testid={testId}
    />
  );
}

const DAYS: readonly BilledDay[] = ['today', 'yesterday', 'other'];
const DAY_KEY: Readonly<Record<BilledDay, PurchasingKey>> = {
  today: 'purchasing.bill.today',
  yesterday: 'purchasing.bill.yesterday',
  other: 'purchasing.bill.otherDay',
};

export interface BillDialogProps {
  /** The bill being corrected; null for a new one, which opens at `start`. */
  readonly bill?: BillDetailRow | undefined;
  readonly start: BillDraft | null;
  readonly onClose: () => void;
  readonly onDone: (billId: string) => void;
}

/** Catat tagihan, or a bill corrected: the supplier's nota, its parts and prices, and its terms. */
export function BillDialog({ bill, start, onClose, onDone }: BillDialogProps): React.JSX.Element {
  const [from] = useState(() => start ?? billDraftOfBill(bill));
  const [draft, setDraft] = useState<BillDraft>(from);
  const [reloadNonce, setReloadNonce] = useState(0);
  const testId = 'purchasing.desk.billForm';
  const suppliers = usePurchasingQuery(
    async (rt) => (await rt.query('listSuppliers', { text: '', includeArchived: false })).rows,
    `desk.billForm.suppliers:${String(reloadNonce)}`,
  );
  const at = Date.now();
  const { runner, gap, due, save } = useSaveBill(draft, at, bill?.id, onDone);

  return (
    <TaskDialog
      title={tp(bill === undefined ? 'purchasing.bill.newTitle' : 'purchasing.bill.editTitle')}
      description={bill?.billNumber ?? draft.orderNumber ?? undefined}
      runner={runner}
      dirty={billDraftChanged(draft, from)}
      discard={discardCopy()}
      onClose={onClose}
      submitLabel={tp('purchasing.bill.save')}
      onSubmit={save}
      submitDisabled={gap !== null}
      hint={gap === null ? null : tp(gap)}
      size="lg"
      testId={testId}
    >
      <div>
        <p className="mb-2 text-small font-semibold text-text">{tp('purchasing.bill.supplier')}</p>
        <QueryPanel query={suppliers} onRetry={() => setReloadNonce((n) => n + 1)}>
          {(rows) =>
            draft.orderId !== null ? (
              <p className="text-body text-text" data-testid={`${testId}.fromOrder`}>
                {rows.find((row) => row.id === draft.supplierId)?.name ?? ''}
              </p>
            ) : rows.length === 0 ? (
              <p className="text-body text-text-muted">{tp('purchasing.form.noSuppliers')}</p>
            ) : (
              <PickList
                options={supplierOptions(rows)}
                value={draft.supplierId}
                onChange={(supplierId) => setDraft({ ...draft, supplierId })}
                label={tp('purchasing.bill.supplier')}
                searchHint={tp('purchasing.supplier.searchHint')}
                testId={`${testId}.supplier`}
              />
            )
          }
        </QueryPanel>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <TextField
          label={tp('purchasing.bill.supplierRef')}
          value={draft.supplierRef}
          onChange={(event) => setDraft({ ...draft, supplierRef: event.target.value })}
          maxLength={MAX_SUPPLIER_REF}
          data-testid={`${testId}.supplierRef`}
        />
        <div role="group" aria-label={tp('purchasing.bill.billedOn')}>
          <p className="mb-2 text-small font-semibold text-text">
            {tp('purchasing.bill.billedOn')}
          </p>
          <Segmented
            label={tp('purchasing.bill.billedOn')}
            options={DAYS.map((day) => ({ value: day, label: tp(DAY_KEY[day]) }))}
            value={draft.billedDay}
            onChange={(day) => setDraft({ ...draft, billedDay: day })}
            testId={`${testId}.day`}
          />
          {draft.billedDay === 'other' ? (
            <div className="mt-2">
              <DayField
                label={tp('purchasing.bill.dateField')}
                value={draft.billedOther}
                onChange={(billedOther) => setDraft({ ...draft, billedOther })}
                now={at}
                max={at}
                testId={`${testId}.date`}
              />
            </div>
          ) : null}
        </div>
      </div>

      <div role="group" aria-label={tp('purchasing.bill.terms')}>
        <p className="mb-2 text-small font-semibold text-text">{tp('purchasing.bill.terms')}</p>
        <Segmented
          label={tp('purchasing.bill.terms')}
          options={[...BILL_TERMS, 'other' as const].map((term) => ({
            value: String(term),
            label:
              term === 0
                ? tp('purchasing.bill.termNone')
                : term === 'other'
                  ? tp('purchasing.bill.termOther')
                  : tp('purchasing.bill.termDays', { count: term }),
          }))}
          value={draft.term === null ? null : String(draft.term)}
          onChange={(value) =>
            setDraft({
              ...draft,
              term:
                [...BILL_TERMS, 'other' as const].find((term) => String(term) === value) ?? 'other',
            })
          }
          testId={`${testId}.term`}
        />
        {draft.term === 'other' ? (
          <div className="mt-2 max-w-48">
            <TextField
              label={tp('purchasing.bill.termDaysField')}
              value={draft.termDays}
              inputMode="numeric"
              onChange={(event) =>
                setDraft({ ...draft, termDays: event.target.value.replace(/\D/g, '').slice(0, 3) })
              }
              data-testid={`${testId}.termDays`}
            />
          </div>
        ) : null}
        {due === null ? null : (
          <p className="mt-2 text-small text-text-muted" data-testid={`${testId}.due`}>
            {dueText({ dueOn: due })}
          </p>
        )}
      </div>

      <div role="group" aria-label={tp('purchasing.bill.lines')}>
        <p className="mb-2 text-small font-semibold text-text">{tp('purchasing.bill.lines')}</p>
        <PartSearch
          owner="own"
          label={tp('purchasing.form.addPart')}
          picked={new Set(draft.lines.map((line) => line.itemId))}
          onPick={(item) => setDraft(addBillLine(draft, item))}
          testId={`${testId}.part`}
        />
        {draft.lines.length === 0 ? (
          <p className="mt-3 text-body text-text-muted">{tp('purchasing.form.noParts')}</p>
        ) : (
          <ul className="mt-3 flex flex-col" data-testid={`${testId}.lines`}>
            {draft.lines.map((line) => {
              const price = linePrice(line);
              const units = billLineUnits(line);
              const pieces = billLinePiecesText(line);
              return (
                <li
                  key={line.itemId}
                  className="flex flex-col gap-1 border-b border-border py-3 last:border-b-0"
                  data-testid={`${testId}.line.${line.itemId}`}
                >
                  <div className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 text-body font-semibold text-text">
                      {line.name}
                    </span>
                    <IconButton
                      icon={X}
                      label={`${tp('purchasing.form.remove')} ${line.name}`}
                      onClick={() => setDraft(removeBillLine(draft, line.itemId))}
                      data-testid={`${testId}.line.${line.itemId}.remove`}
                    />
                  </div>
                  {units.length === 0 ? null : (
                    <Segmented
                      label={tp('purchasing.form.qty')}
                      options={units}
                      value={line.inPacks ? 'pack' : 'piece'}
                      onChange={(unit) =>
                        setDraft(setBillLineUnit(draft, line.itemId, unit === 'pack'))
                      }
                      size="sm"
                      testId={`${testId}.line.${line.itemId}.unit`}
                    />
                  )}
                  <div className="flex flex-wrap items-end gap-3">
                    <div className="w-40">
                      <QtyField
                        label={billLineQtyLabel(line)}
                        value={line.qty}
                        onChange={(qty) => setDraft(setBillLine(draft, line.itemId, { qty }))}
                        min={1}
                        max={MAX_LINE_QTY}
                        testId={`${testId}.line.${line.itemId}.qty`}
                      />
                    </div>
                    <div className="w-52">
                      <PriceField
                        label={billLinePriceLabel(line)}
                        value={line.price}
                        onChange={(text) =>
                          setDraft(setBillLine(draft, line.itemId, { price: text }))
                        }
                        max={MAX_UNIT_PRICE}
                        testId={`${testId}.line.${line.itemId}.price`}
                      />
                    </div>
                    <span className="tabular ml-auto pb-2 text-body text-text">
                      {price === null ? '' : formatMoney(line.qty * price)}
                    </span>
                  </div>
                  {pieces === null ? null : (
                    <p
                      className="tabular text-small text-text-muted"
                      data-testid={`${testId}.line.${line.itemId}.pieces`}
                    >
                      {pieces}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <PriceField
          label={tp('purchasing.bill.charges')}
          value={draft.charges}
          onChange={(charges) => setDraft({ ...draft, charges })}
          max={MAX_BILL_CHARGES}
          testId={`${testId}.charges`}
        />
        <PriceField
          label={tp('purchasing.bill.discount')}
          value={draft.discount}
          onChange={(discount) => setDraft({ ...draft, discount })}
          max={MAX_BILL_CHARGES}
          testId={`${testId}.discount`}
        />
        <div
          className="flex items-baseline justify-end gap-4 border-t border-border pr-3 pt-3 sm:col-span-2"
          data-testid={`${testId}.total`}
        >
          <span className="text-body font-semibold text-text">{tp('purchasing.bill.total')}</span>
          <span className="tabular text-title font-bold text-text">
            {formatMoney(draftTotal(draft))}
          </span>
        </div>
      </div>

      <TextArea
        label={tp('purchasing.bill.note')}
        value={draft.note}
        onChange={(event) => setDraft({ ...draft, note: event.target.value })}
        maxLength={MAX_PURCHASING_NOTE}
        rows={2}
        data-testid={`${testId}.note`}
      />
    </TaskDialog>
  );
}

function billDraftOfBill(bill: BillDetailRow | undefined): BillDraft {
  if (bill === undefined) throw new Error('BillDialog needs a bill or a start');
  return billDraftOf(bill, Date.now());
}

/** Batalkan tagihan: one entered by mistake, with why. It stays in the history. */
export function VoidBillDialog({
  bill,
  onClose,
  onDone,
}: {
  readonly bill: BillDetailRow;
  readonly onClose: () => void;
  readonly onDone: () => void;
}): React.JSX.Element {
  const { runner, reason, setReason, save } = useVoidBill(bill, onDone);
  const testId = 'purchasing.desk.voidBill';
  return (
    <TaskDialog
      title={tp('purchasing.bill.voidTitle')}
      description={`${bill.billNumber} · ${formatMoney(bill.total)}`}
      runner={runner}
      dirty={reason.trim() !== ''}
      discard={discardCopy()}
      onClose={onClose}
      submitLabel={tp('purchasing.bill.voidConfirm')}
      destructive
      onSubmit={save}
      submitDisabled={reason.trim() === ''}
      hint={reason.trim() === '' ? tp('purchasing.bill.voidReasonFirst') : null}
      size="sm"
      testId={testId}
    >
      <p className="text-body text-text-muted">{tp('purchasing.bill.voidHint')}</p>
      <TextArea
        label={tp('purchasing.bill.voidReason')}
        value={reason}
        onChange={(event) => setReason(event.target.value)}
        maxLength={MAX_PURCHASING_NOTE}
        rows={2}
        data-testid={`${testId}.reason`}
      />
    </TaskDialog>
  );
}
