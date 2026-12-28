// Supplier bills on the counter PC, for whoever reads them: the bill open beside the Tagihan list
// and the dialogs that record, correct or void one. The form's state
// and checks are the phone's (`bills/bill-form`).
import { formatDay, formatMoney, t } from '@bolusi/i18n';
import {
  Banner,
  Button,
  ConfirmDialog,
  Chip,
  IconButton,
  TextArea,
  TextField,
  OverflowText,
  Segmented,
  type ColumnDef,
  RecordNumber,
} from '@bolusi/ui-web';
import { Ban, Check, FileImage, TriangleAlert, X } from 'lucide-react';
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
  billedBeforeText,
  billDraftOf,
  billLinePiecesText,
  billLineQtyLabel,
  billLinePriceLabel,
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
import { usePurchasingQuery, usePurchasingRuntime } from '../runtime.js';
import { PartSearch } from '../../inventory/desktop/PartSearch.js';
import { entryDiscardCopy } from '../../screen-kit/discard-copy.js';
import { dayStart } from '../../money/kas.js';
import { billStanding } from '../payments/pay-form.js';

import { RecordPane } from '../../screen-kit/desktop/record-view.js';
import { billPage, voidBillLines, type BillMove } from '../bills/bill-page.js';
import { NotaPhotos } from './NotaPhotos.js';
import { PayDialog, VoidPaymentDialog } from './payments.js';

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
  const [task, setTask] = useState<BillMove | { readonly kind: 'none' }>({ kind: 'none' });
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
    <RecordPane
      title={tp('purchasing.bill.tab')}
      query={query}
      page={bill === undefined ? undefined : billPage(bill, { pays, today: dayStart(Date.now()) })}
      onRetry={() => setReloadNonce((n) => n + 1)}
      onMove={(move) => {
        say(null);
        setTask(move);
      }}
      onClose={onClose}
      closeLabel={tp('purchasing.desk.close')}
      notice={shown === null ? null : { text: tp(shown), tone: 'success' }}
      onClearNotice={() => say(null)}
      testId={testId}
    >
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
          payee={bill.supplierName}
          bill={bill}
          payment={task.payment}
          onClose={() => setTask({ kind: 'none' })}
          onDone={() => {
            setTask({ kind: 'none' });
            setDone('purchasing.done.paymentVoided');
          }}
        />
      ) : null}
    </RecordPane>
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
  /** Closes this and shows a bill it names; absent where there is nowhere to show one. */
  readonly onOpenBill?: ((billId: string) => void) | undefined;
}

/** Catat tagihan, or a bill corrected: the supplier's nota, its parts and prices, and its terms. */
export function BillDialog({
  bill,
  start,
  onClose,
  onDone,
  onOpenBill,
}: BillDialogProps): React.JSX.Element {
  const [from] = useState(() => start ?? billDraftOfBill(bill));
  const [draft, setDraft] = useState<BillDraft>(from);
  const [viewing, setViewing] = useState(false);
  const dayTyped = { number: draft.fromPhoto?.number === true, day: false };
  const [reloadNonce, setReloadNonce] = useState(0);
  const testId = 'purchasing.desk.billForm';
  const suppliers = usePurchasingQuery(
    async (rt) => (await rt.query('listSuppliers', { text: '', includeArchived: false })).rows,
    `desk.billForm.suppliers:${String(reloadNonce)}`,
  );
  const at = Date.now();
  const { runner, notaTaken, gap, odd, due, save } = useSaveBill(draft, at, bill?.id, onDone);
  // Another bill to look at: what is typed here is asked about first.
  const [leavingTo, setLeavingTo] = useState<string | null>(null);
  const dirty = billDraftChanged(draft, from);
  const seeBill = (billId: string | null | undefined, id: string): React.JSX.Element | null =>
    billId == null || onOpenBill === undefined ? null : (
      <Button
        label={tp('purchasing.bill.see')}
        variant="text"
        size="sm"
        className={id === 'notaTaken.open' ? '-ml-2 self-start' : undefined}
        onClick={() => (dirty ? setLeavingTo(billId) : onOpenBill(billId))}
        data-testid={`${testId}.${id}`}
      />
    );
  const billedBefore = billedBeforeText(draft);
  const leave = entryDiscardCopy();

  return (
    <TaskDialog
      title={tp(bill === undefined ? 'purchasing.bill.newTitle' : 'purchasing.bill.editTitle')}
      description={bill?.billNumber ?? draft.orderNumber ?? undefined}
      runner={runner}
      dirty={dirty}
      discard={leave}
      onClose={onClose}
      submitLabel={tp('purchasing.bill.save')}
      onSubmit={save}
      submitDisabled={gap !== null}
      hint={gap === null ? odd.message : tp(gap)}
      size="lg"
      testId={testId}
    >
      {viewing ? (
        <NotaPhotos pages={draft.notaPhotos ?? []} start={0} onClose={() => setViewing(false)} />
      ) : null}
      {billedBefore === null ? null : (
        <div data-testid={`${testId}.billedBefore`}>
          <Banner
            tone="warning"
            message={billedBefore}
            action={seeBill(draft.billedBefore?.billId, 'billedBefore.open')}
          />
        </div>
      )}
      <ConfirmDialog
        open={leavingTo !== null}
        title={leave.title}
        message={leave.message}
        confirmLabel={leave.confirm}
        cancelLabel={leave.keep}
        closeLabel={t('core.action.close')}
        destructive
        onConfirm={() => {
          if (leavingTo !== null) onOpenBill?.(leavingTo);
        }}
        onCancel={() => setLeavingTo(null)}
        testId={`${testId}.leaveToBill`}
      />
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
        <div>
          <TextField
            label={tp('purchasing.bill.supplierRef')}
            value={draft.supplierRef}
            onChange={(event) =>
              setDraft({
                ...draft,
                supplierRef: event.target.value,
                fromPhoto: { number: false, day: draft.fromPhoto?.day === true },
              })
            }
            error={notaTaken?.text}
            hint={draft.fromPhoto?.number === true ? tp('purchasing.bill.fromNota') : undefined}
            maxLength={MAX_SUPPLIER_REF}
            data-testid={`${testId}.supplierRef`}
          />
          {(draft.notaPhotos ?? []).length === 0 ? null : (
            <Button
              label={tp('purchasing.bill.seeNota')}
              icon={FileImage}
              variant="text"
              size="sm"
              className="-ml-2 self-start"
              onClick={() => setViewing(true)}
              // A number read off the photo is checked first, not typed over by the first key.
              {...(from.fromPhoto?.number === true ? { 'data-dialog-focus': '' } : {})}
              data-testid={`${testId}.seeNota`}
            />
          )}
          {seeBill(notaTaken?.billId, 'notaTaken.open')}
        </div>
        <div role="group" aria-label={tp('purchasing.bill.billedOn')}>
          <p className="mb-2 text-small font-semibold text-text">
            {tp('purchasing.bill.billedOn')}
          </p>
          <Segmented
            label={tp('purchasing.bill.billedOn')}
            options={DAYS.map((day) => ({ value: day, label: tp(DAY_KEY[day]) }))}
            value={draft.billedDay}
            onChange={(day) => setDraft({ ...draft, billedDay: day, fromPhoto: dayTyped })}
            testId={`${testId}.day`}
          />
          {draft.billedDay === 'other' ? (
            <div className="mt-2">
              <DayField
                label={tp('purchasing.bill.dateField')}
                value={draft.billedOther}
                onChange={(billedOther) => setDraft({ ...draft, billedOther, fromPhoto: dayTyped })}
                now={at}
                max={at}
                testId={`${testId}.date`}
              />
            </div>
          ) : null}
          {draft.fromPhoto?.day === true ? (
            <p className="mt-1 text-small text-text-muted" data-testid={`${testId}.dayFromNota`}>
              {tp('purchasing.bill.fromNota')}
            </p>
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
                  {odd.noteOf(line.itemId) === null ? null : (
                    <p
                      className="text-small text-warning"
                      data-testid={`${testId}.line.${line.itemId}.odd`}
                    >
                      {odd.noteOf(line.itemId)}
                    </p>
                  )}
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
      discard={entryDiscardCopy()}
      onClose={onClose}
      submitLabel={tp('purchasing.bill.voidConfirm')}
      destructive
      onSubmit={save}
      submitDisabled={reason.trim() === ''}
      hint={reason.trim() === '' ? tp('purchasing.bill.voidReasonFirst') : null}
      size="sm"
      testId={testId}
    >
      <div className="flex flex-col gap-1 text-body text-text-muted">
        {voidBillLines(bill).map((line) => (
          <p key={line}>{line}</p>
        ))}
      </div>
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
