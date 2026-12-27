// Supplier returns on the counter PC: the Retur table, a return open beside it, and its tasks as
// dialogs (send parts back, record what the supplier did). The forms' state and checks are the
// phone's (returns/return-form, actions).
import { formatDay, formatMoney, t } from '@bolusi/i18n';
import {
  Banner,
  Chip,
  ChoiceList,
  IconButton,
  OverflowText,
  RecordNumber,
  Segmented,
  TextArea,
  TextField,
  type ColumnDef,
} from '@bolusi/ui-web';
import { X } from 'lucide-react';
import { useState } from 'react';

import { entryDiscardCopy } from '../../screen-kit/discard-copy.js';
import { QueryPanel, TaskDialog, type DiscardCopy } from '../../screen-kit/desktop/index.js';
import { MoneyField } from '../../screen-kit/desktop/money-field.js';
import { PickList } from '../../screen-kit/desktop/pick-list.js';
import { QtyField } from '../../inventory/desktop/fields.js';
import { PartSearch } from '../../inventory/desktop/PartSearch.js';
import {
  useSendReturn,
  useSettleReturn,
  useUndoReturn,
  type ReturnUndo,
  useVoidSupplierCredit,
} from '../actions.js';
import {
  MAX_PAYMENT,
  MAX_PAYMENT_REFERENCE,
  MAX_PURCHASING_NOTE,
  MAX_RETURN_REASON,
} from '../constants.js';
import { tp, type PurchasingKey } from '../i18n.js';
import { supplierOptions } from '../order-form.js';
import { wholeParts } from '../../shared/whole-parts.js';
import type { ReturnCreditRow, ReturnDetailRow, ReturnRow } from '../returns/queries.js';
import {
  EMPTY_RETURN,
  OUTCOME_LABEL,
  PLACE_LABEL,
  RETURN_PROBLEM_KEY,
  SETTLE_RETURN_PROBLEM_KEY,
  addReturnLine,
  heldIn,
  openReturnLines,
  outcomeHint,
  placesOf,
  removeReturnLine,
  returnChanged,
  returnChip,
  returnLineMax,
  returnProblem,
  setReturnSupplier,
  returnProgress,
  setReturnPlace,
  setReturnQty,
  type ReturnDraft,
} from '../returns/return-form.js';
import { usePurchasingQuery } from '../runtime.js';
import { RecordPane } from '../../screen-kit/desktop/record-view.js';
import type { ReturnMove } from '../returns/return-page.js';
import { useReturnPage } from '../returns/use-return-page.js';
import { ShippingDialog } from './claims.js';
import { sendToSupplier } from './send-message.js';
import { returnStage } from '../returns/machine.js';
import { CHIP_ICON } from '../../screen-kit/desktop/chip-icon.js';

/** The credit choice that lowers no bill: held as the supplier's credit. */
const HELD = 'held';

function returnDiscardCopy(): DiscardCopy {
  return {
    title: tp('purchasing.return.discard.title'),
    message: tp('purchasing.return.discard.message'),
    confirm: tp('purchasing.discard.confirm'),
    keep: tp('purchasing.discard.keep'),
  };
}

// ── the table ──────────────────────────────────────────────────────────────────────────────────

export function returnColumns(): ColumnDef<ReturnRow, unknown>[] {
  return [
    {
      id: 'supplier',
      accessorFn: (row) => row.supplierName,
      header: tp('purchasing.desk.col.supplier'),
      meta: { track: 'minmax(220px, 3fr)' },
      cell: ({ row: { original: row } }) => (
        <span className="flex min-w-0 flex-col">
          <OverflowText text={row.supplierName} className="text-body font-semibold text-text" />
          <OverflowText text={row.reason} className="text-small text-text-muted" />
        </span>
      ),
    },
    {
      id: 'return',
      accessorFn: (row) => row.returnNumber,
      header: tp('purchasing.return.title'),
      meta: { track: 'minmax(150px, 1fr)', fold: 1 },
      cell: ({ row: { original: row } }) => (
        <span className="flex min-w-0 flex-col">
          <RecordNumber value={row.returnNumber} />
          <span className="tabular text-small text-text-muted">{formatDay(row.sentAt)}</span>
        </span>
      ),
    },
    {
      id: 'open',
      accessorFn: (row) => row.open,
      header: tp('purchasing.desk.col.parts'),
      meta: { track: 'minmax(200px, 2fr)', fold: 2 },
      cell: ({ row: { original: row } }) => (
        <span className="text-body text-text">{returnProgress(row)}</span>
      ),
    },
    {
      id: 'stage',
      accessorFn: (row) => returnStage(row) === 'out',
      header: tp('purchasing.desk.col.stage'),
      meta: { track: 'minmax(150px, auto)' },
      enableSorting: false,
      cell: ({ row: { original: row } }) => {
        const chip = returnChip(row);
        return (
          <span data-testid={`purchasing.desk.returns.stage.${row.id}`}>
            <Chip label={tp(chip.key)} icon={CHIP_ICON[chip.icon]} tone={chip.tone} />
          </span>
        );
      },
    },
  ];
}

// ── the pane ───────────────────────────────────────────────────────────────────────────────────

export interface ReturnPaneProps {
  readonly returnId: string;
  readonly onClose: () => void;
  readonly notice: PurchasingKey | null;
  readonly onClearNotice: () => void;
}

export function ReturnPane({
  returnId,
  onClose,
  notice,
  onClearNotice,
}: ReturnPaneProps): React.JSX.Element {
  const { query, row, page, reload, shown, say, send } = useReturnPage({
    returnId,
    copies: true,
    sendToSupplier,
    notice,
    onClearNotice,
  });
  const [task, setTask] = useState<Exclude<ReturnMove, { readonly kind: 'message' }> | null>(null);
  const move = (to: ReturnMove): void => {
    if (to.kind === 'message') return send(row!, to.shipping);
    say(null);
    setTask(to);
  };
  const close = (): void => setTask(null);
  /** The dialog closes, and the pane says what it did. */
  const finish = (key: PurchasingKey): void => {
    close();
    say(key);
  };
  return (
    <RecordPane
      title={tp('purchasing.return.title')}
      query={query}
      page={page}
      onRetry={reload}
      onMove={move}
      onClose={onClose}
      closeLabel={tp('purchasing.desk.close')}
      notice={
        shown === null
          ? null
          : {
              text: tp(shown),
              tone: shown === 'purchasing.desk.copyFailed' ? 'danger' : 'success',
            }
      }
      onClearNotice={() => say(null)}
      testId="purchasing.desk.return"
    >
      {row === undefined || task === null ? null : task.kind === 'voidCredit' ? (
        <VoidCreditDialog
          credit={task.credit}
          supplierName={row.supplierName}
          onClose={close}
          onDone={() => finish('purchasing.return.done.creditVoided')}
        />
      ) : task.kind === 'undoAnswer' || task.kind === 'cancel' ? (
        <UndoReturnDialog
          row={row}
          undo={task}
          onClose={close}
          onDone={() =>
            finish(
              task.kind === 'cancel'
                ? 'purchasing.return.done.cancelled'
                : 'purchasing.return.done.undone',
            )
          }
        />
      ) : task.kind === 'shipping' ? (
        <ShippingDialog
          row={row}
          shipping={task.shipping}
          onClose={close}
          onDone={() => {
            finish('purchasing.shipping.saved');
            reload();
          }}
        />
      ) : (
        <SettleReturnDialog
          row={row}
          onClose={close}
          onDone={() => finish('purchasing.return.done.settled')}
        />
      )}
    </RecordPane>
  );
}

// ── sending ────────────────────────────────────────────────────────────────────────────────────

export interface ReturnDialogProps {
  readonly onClose: () => void;
  readonly onDone: (returnId: string) => void;
  /** Where the return starts: what came in over an order, or nothing. */
  readonly initial?: ReturnDraft | undefined;
}

/** Retur ke supplier: the supplier, the parts from good stock or Rusak, and why. */
export function ReturnDialog({ onClose, onDone, initial }: ReturnDialogProps): React.JSX.Element {
  const { runner, send } = useSendReturn(onDone);
  const [draft, setDraft] = useState<ReturnDraft>(initial ?? EMPTY_RETURN);
  const [reloadNonce, setReloadNonce] = useState(0);
  const suppliers = usePurchasingQuery(
    async (rt) => (await rt.query('listSuppliers', {})).rows,
    `desk.returnSuppliers:${String(reloadNonce)}`,
  );
  const problem = returnProblem(draft);
  const testId = 'purchasing.desk.returnForm';
  return (
    <TaskDialog
      title={tp('purchasing.return.form.title')}
      runner={runner}
      dirty={returnChanged(draft)}
      discard={returnDiscardCopy()}
      onClose={onClose}
      submitLabel={tp('purchasing.return.form.send')}
      onSubmit={() => send(draft)}
      submitDisabled={problem !== null}
      hint={
        problem === null ? tp('purchasing.return.form.leaves') : tp(RETURN_PROBLEM_KEY[problem])
      }
      size="lg"
      testId={testId}
    >
      <div>
        <p className="mb-2 text-small font-semibold text-text">
          {tp('purchasing.return.form.supplier')}
        </p>
        <QueryPanel query={suppliers} onRetry={() => setReloadNonce((n) => n + 1)}>
          {(rows) =>
            rows.length === 0 ? (
              <p className="text-body text-text-muted">{tp('purchasing.form.noSuppliers')}</p>
            ) : (
              <PickList
                options={supplierOptions(rows)}
                value={draft.supplierId}
                onChange={(supplierId) => setDraft(setReturnSupplier(draft, supplierId))}
                label={tp('purchasing.return.form.supplier')}
                searchHint={tp('purchasing.supplier.searchHint')}
                testId={`${testId}.supplier`}
              />
            )
          }
        </QueryPanel>
      </div>

      <div role="group" aria-label={tp('purchasing.return.form.parts')}>
        <p className="mb-2 text-small font-semibold text-text">
          {tp('purchasing.return.form.parts')}
        </p>
        <PartSearch
          owner="own"
          label={tp('purchasing.return.form.addPart')}
          picked={new Set(draft.lines.map((line) => line.itemId))}
          onPick={(item) => setDraft(addReturnLine(draft, item))}
          withRusak
          testId={`${testId}.part`}
        />
        {draft.lines.length === 0 ? (
          <p className="mt-3 text-body text-text-muted">{tp('purchasing.return.form.noParts')}</p>
        ) : (
          <ul className="mt-3 flex flex-col" data-testid={`${testId}.lines`}>
            {draft.lines.map((line) => {
              const places = placesOf(line);
              const held = heldIn(line, line.place);
              return (
                <li
                  key={line.itemId}
                  className="flex flex-col gap-2 border-b border-border py-3 last:border-b-0"
                  data-testid={`${testId}.line.${line.itemId}`}
                >
                  <div className="flex items-end gap-2">
                    <div className="min-w-0 flex-1">
                      <QtyField
                        label={line.name}
                        value={line.qty}
                        onChange={(qty) => setDraft(setReturnQty(draft, line.itemId, qty))}
                        min={1}
                        max={Math.max(1, returnLineMax(line))}
                        hint={
                          held === 0
                            ? tp('purchasing.return.form.noneHere')
                            : places.length > 1
                              ? undefined
                              : tp('purchasing.return.form.held', {
                                  qty: held,
                                  place: tp(PLACE_LABEL[line.place]),
                                })
                        }
                        testId={`${testId}.line.${line.itemId}.qty`}
                      />
                    </div>
                    <IconButton
                      icon={X}
                      label={`${tp('purchasing.form.remove')} ${line.name}`}
                      onClick={() => setDraft(removeReturnLine(draft, line.itemId))}
                      data-testid={`${testId}.line.${line.itemId}.remove`}
                    />
                  </div>
                  {places.length > 1 ? (
                    <Segmented
                      options={places.map((place) => ({
                        value: place,
                        label: tp('purchasing.return.form.held', {
                          qty: heldIn(line, place),
                          place: tp(PLACE_LABEL[place]),
                        }),
                      }))}
                      value={line.place}
                      onChange={(place) => setDraft(setReturnPlace(draft, line.itemId, place))}
                      label={`${tp('purchasing.return.form.from')}: ${line.name}`}
                      size="sm"
                      testId={`${testId}.line.${line.itemId}.place`}
                    />
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <TextArea
        label={tp('purchasing.return.form.reason')}
        value={draft.reason}
        onChange={(event) => setDraft({ ...draft, reason: event.target.value })}
        maxLength={MAX_RETURN_REASON}
        rows={2}
        data-testid={`${testId}.reason`}
      />
    </TaskDialog>
  );
}

// ── settling ───────────────────────────────────────────────────────────────────────────────────

export interface SettleReturnDialogProps {
  readonly row: ReturnDetailRow;
  readonly onClose: () => void;
  readonly onDone: () => void;
}

/** Hasil retur: what the supplier did with some of the parts still out. */
export function SettleReturnDialog({
  row,
  onClose,
  onDone,
}: SettleReturnDialogProps): React.JSX.Element {
  const form = useSettleReturn(row, onDone);
  const { draft } = form;
  const lines = openReturnLines(row);
  const testId = 'purchasing.desk.returnSettle';
  return (
    <TaskDialog
      title={tp('purchasing.return.settle.title')}
      description={wholeParts([row.supplierName, row.returnNumber])}
      runner={form.runner}
      dirty={form.dirty}
      discard={entryDiscardCopy()}
      onClose={onClose}
      submitLabel={tp('purchasing.return.settle.save')}
      onSubmit={form.save}
      submitDisabled={form.problem !== null}
      hint={form.problem === null ? null : tp(SETTLE_RETURN_PROBLEM_KEY[form.problem])}
      size="md"
      testId={testId}
    >
      <div className="flex flex-col gap-2">
        <p className="text-small font-semibold text-text">
          {tp('purchasing.return.settle.outcome')}
        </p>
        <Segmented
          options={form.outcomes.map((outcome) => ({
            value: outcome,
            label: tp(OUTCOME_LABEL[outcome]),
          }))}
          value={draft.outcome}
          onChange={(outcome) => form.set({ outcome })}
          label={tp('purchasing.return.settle.outcome')}
          testId={`${testId}.outcome`}
        />
        {draft.outcome === null ? null : (
          <p className="text-small text-text-muted" data-testid={`${testId}.hint`}>
            {outcomeHint(draft.outcome, lines)}
          </p>
        )}
      </div>
      {draft.outcome === 'credited' ? (
        <>
          <MoneyField
            label={tp('purchasing.return.settle.amount')}
            prefix={tp('purchasing.desk.currency')}
            value={draft.amount === '' ? null : Number(draft.amount)}
            onChange={(amount) => form.set({ amount: amount === null ? '' : String(amount) })}
            max={MAX_PAYMENT}
            data-testid={`${testId}.amount`}
          />
          <div>
            <p className="mb-2 text-small font-semibold text-text">
              {tp('purchasing.return.settle.against')}
            </p>
            <ChoiceList
              options={[
                { value: HELD, label: tp('purchasing.return.settle.held') },
                ...form.bills.map((bill) => ({
                  value: bill.id,
                  label: tp('purchasing.return.settle.billOwed', {
                    bill: bill.billNumber,
                    amount: formatMoney(bill.balance),
                  }),
                })),
              ]}
              value={draft.billId ?? HELD}
              onChange={(billId) => form.set({ billId: billId === HELD ? null : billId })}
              label={tp('purchasing.return.settle.against')}
              testId={`${testId}.bill`}
            />
          </div>
          <TextField
            label={tp('purchasing.return.settle.reference')}
            value={draft.reference}
            onChange={(event) => form.set({ reference: event.target.value })}
            maxLength={MAX_PAYMENT_REFERENCE}
            data-testid={`${testId}.reference`}
          />
        </>
      ) : null}
      {lines.map((line) => (
        <QtyField
          key={line.itemId}
          label={line.name}
          value={draft.counts[line.itemId] ?? 0}
          onChange={(qty) => form.setCount(line.itemId, qty)}
          max={line.open}
          hint={tp('purchasing.return.settle.open', { count: line.open })}
          testId={`${testId}.line.${line.itemId}`}
        />
      ))}
      <TextArea
        label={tp('purchasing.return.settle.note')}
        value={draft.note}
        onChange={(event) => form.set({ note: event.target.value })}
        maxLength={MAX_PURCHASING_NOTE}
        rows={2}
        data-testid={`${testId}.note`}
      />
    </TaskDialog>
  );
}

/** Batalkan hasil retur, or the return itself: entered wrong, with why. It stays in the history. */
function UndoReturnDialog({
  row,
  undo,
  onClose,
  onDone,
}: {
  readonly row: ReturnDetailRow;
  readonly undo: ReturnUndo;
  readonly onClose: () => void;
  readonly onDone: () => void;
}): React.JSX.Element {
  const form = useUndoReturn(row, undo, onDone);
  const testId = `purchasing.desk.${undo.kind}`;
  return (
    <TaskDialog
      title={form.action}
      description={wholeParts([row.supplierName, row.returnNumber])}
      runner={form.runner}
      dirty={form.reason.trim() !== ''}
      discard={entryDiscardCopy()}
      onClose={onClose}
      // An answer that cannot be undone: there is nothing to press but the way back.
      nothingToKeep={form.blocked}
      submitLabel={form.blocked ? t('core.action.back') : form.action}
      destructive={!form.blocked}
      onSubmit={form.blocked ? onClose : form.save}
      submitDisabled={!form.blocked && !form.ready}
      hint={form.ready || form.blocked ? null : tp('purchasing.bill.voidReasonFirst')}
      size="sm"
      testId={testId}
    >
      <div>
        <p className="text-body font-semibold text-text">{form.title}</p>
        <p className="text-body text-text">{form.summary}</p>
      </div>
      {form.blocked ? (
        <Banner tone="warning" message={form.consequence} />
      ) : (
        <>
          <p className="text-body text-text-muted">{form.consequence}</p>
          <TextArea
            label={tp('purchasing.bill.voidReason')}
            value={form.reason}
            onChange={(event) => form.setReason(event.target.value)}
            maxLength={MAX_RETURN_REASON}
            rows={2}
            data-testid={`${testId}.reason`}
          />
        </>
      )}
    </TaskDialog>
  );
}

/** Batalkan kredit: a credit note entered wrong, with why. Its result goes with it. */
function VoidCreditDialog({
  credit,
  supplierName,
  onClose,
  onDone,
}: {
  readonly credit: ReturnCreditRow;
  readonly supplierName: string;
  readonly onClose: () => void;
  readonly onDone: () => void;
}): React.JSX.Element {
  const { runner, reason, setReason, save } = useVoidSupplierCredit(credit, onDone);
  const testId = 'purchasing.desk.voidCredit';
  return (
    <TaskDialog
      title={tp('purchasing.return.voidCreditTitle')}
      description={wholeParts([formatMoney(credit.amount), supplierName])}
      runner={runner}
      dirty={reason.trim() !== ''}
      discard={entryDiscardCopy()}
      onClose={onClose}
      submitLabel={tp('purchasing.return.voidCredit')}
      destructive
      onSubmit={save}
      submitDisabled={reason.trim() === ''}
      hint={reason.trim() === '' ? tp('purchasing.bill.voidReasonFirst') : null}
      size="sm"
      testId={testId}
    >
      <p className="text-body text-text-muted">{tp('purchasing.return.voidCreditHint')}</p>
      <TextArea
        label={tp('purchasing.bill.voidReason')}
        value={reason}
        onChange={(event) => setReason(event.target.value)}
        maxLength={MAX_RETURN_REASON}
        rows={2}
        data-testid={`${testId}.reason`}
      />
    </TaskDialog>
  );
}
