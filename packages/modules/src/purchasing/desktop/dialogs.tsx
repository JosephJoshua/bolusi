// Buying's tasks on the counter PC, each a dialog over the orders: write or finish an order, receive
// what came, and keep the suppliers. The rules and the form's state are the phone's (`order-form`).
import { formatMoney, formatPhone, t } from '@bolusi/i18n';
import {
  Button,
  ChoiceList,
  ConfirmDialog,
  Dialog,
  IconButton,
  Tabs,
  TextArea,
  TextField,
} from '@bolusi/ui-web';
import { Camera, ChevronRight, Plus, X } from 'lucide-react';
import { useState } from 'react';

import { QueryPanel, TaskDialog, type DiscardCopy } from '../../screen-kit/desktop/index.js';
import { useDoneNote } from '../../screen-kit/index.js';
import { MAX_UNIT_COST } from '../../inventory/constants.js';
import { QtyField } from '../../inventory/desktop/fields.js';
import { MoneyField } from '../../screen-kit/desktop/money-field.js';
import { PickList } from '../../screen-kit/desktop/pick-list.js';
import { NotaReview } from './nota-review.js';
import { SupplierRefundDialog } from './payments.js';
import { PartSearch } from '../../inventory/desktop/PartSearch.js';
import { useSaveOrder, useSupplierForm, useVoidReceipt } from '../actions.js';
import {
  MAX_LINE_QTY,
  MAX_PURCHASING_NOTE,
  MAX_SUPPLIER_NAME,
  MAX_SUPPLIER_PHONE,
} from '../constants.js';
import { tp } from '../i18n.js';
import {
  EMPTY_ORDER,
  addLine,
  canSave,
  draftChanged,
  draftOf,
  receiptChoiceLabel,
  receiptItemsLine,
  receiveHint,
  receiveLines,
  removeLine,
  setQty,
  supplierOptions,
  type OrderDraft,
} from '../order-form.js';
import type { OrderDetailRow, ReceiptRow, SupplierRow } from '../queries.js';
import { notaGap, receivedRp, useReceiveForm, type ReceiveForm } from '../receive-form.js';
import { usePurchasingQuery } from '../runtime.js';
import { useSupplierCredit } from '../refund.js';
import { parseRupiah } from '../../shared/rupiah.js';

export function discardCopy(): DiscardCopy {
  return {
    title: tp('purchasing.discard.title'),
    message: tp('purchasing.discard.message'),
    confirm: tp('purchasing.discard.confirm'),
    keep: tp('purchasing.discard.keep'),
  };
}

export interface OrderDialogProps {
  /** The draft being finished; absent for a new order. */
  readonly order?: OrderDetailRow | undefined;
  /** A new order filled in elsewhere (Tanya AI), to check and place. */
  readonly start?: OrderDraft | undefined;
  readonly onClose: () => void;
  /** Saved: placed, or kept as a draft. */
  readonly onDone: (orderId: string, placed: boolean) => void;
}

/**
 * Pesanan baru, or a draft finished: the supplier, the parts and how many of each, and a note for
 * the supplier. "Pesan" places it; "Simpan draf" keeps it to finish later.
 */
export function OrderDialog({
  order,
  start: filled,
  onClose,
  onDone,
}: OrderDialogProps): React.JSX.Element {
  const { runner, save: saveOrder } = useSaveOrder(order?.id, onDone);
  const start = order === undefined ? (filled ?? EMPTY_ORDER) : draftOf(order);
  const [draft, setDraft] = useState<OrderDraft>(start);
  const [addingSupplier, setAddingSupplier] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const testId = 'purchasing.desk.form';
  const suppliers = usePurchasingQuery(
    async (rt) => (await rt.query('listSuppliers', { text: '', includeArchived: false })).rows,
    `desk.form.suppliers:${String(reloadNonce)}`,
  );

  const save = (place: boolean): void => saveOrder(draft, place);
  const ready = canSave(draft);

  return (
    <>
      <TaskDialog
        title={tp(order === undefined ? 'purchasing.form.newTitle' : 'purchasing.form.editTitle')}
        description={order?.orderNumber}
        runner={runner}
        dirty={draftChanged(draft, start)}
        discard={discardCopy()}
        onClose={onClose}
        submitLabel={tp('purchasing.action.place')}
        onSubmit={() => save(true)}
        submitDisabled={!ready}
        hint={ready ? null : tp('purchasing.form.pickFirst')}
        secondary={{
          label: tp('purchasing.action.saveDraft'),
          onClick: () => save(false),
          testId: `${testId}.saveDraft`,
        }}
        size="lg"
        testId={testId}
      >
        <div>
          <div className="mb-2 flex items-center justify-between gap-2">
            <p className="text-small font-semibold text-text">{tp('purchasing.form.supplier')}</p>
            <Button
              label={tp('purchasing.supplier.add')}
              variant="text"
              size="sm"
              icon={Plus}
              className="-my-1"
              onClick={() => setAddingSupplier(true)}
              data-testid={`${testId}.addSupplier`}
            />
          </div>
          <QueryPanel query={suppliers} onRetry={() => setReloadNonce((n) => n + 1)}>
            {(rows) =>
              rows.length === 0 ? (
                <p className="text-body text-text-muted">{tp('purchasing.form.noSuppliers')}</p>
              ) : (
                <PickList
                  options={supplierOptions(rows)}
                  value={draft.supplierId}
                  onChange={(supplierId) => setDraft({ ...draft, supplierId })}
                  label={tp('purchasing.form.supplier')}
                  searchHint={tp('purchasing.supplier.searchHint')}
                  testId={`${testId}.supplier`}
                />
              )
            }
          </QueryPanel>
        </div>

        <div role="group" aria-label={tp('purchasing.order.lines')}>
          <p className="mb-2 text-small font-semibold text-text">{tp('purchasing.order.lines')}</p>
          <PartSearch
            label={tp('purchasing.form.addPart')}
            picked={new Set(draft.lines.map((line) => line.itemId))}
            onPick={(item) => setDraft(addLine(draft, item))}
            testId={`${testId}.part`}
          />
          {draft.lines.length === 0 ? (
            <p className="mt-3 text-body text-text-muted">{tp('purchasing.form.noParts')}</p>
          ) : (
            <ul className="mt-3 flex flex-col" data-testid={`${testId}.lines`}>
              {draft.lines.map((line) => (
                <li
                  key={line.itemId}
                  className="flex items-end gap-2 border-b border-border py-3 last:border-b-0"
                  data-testid={`${testId}.line.${line.itemId}`}
                >
                  <div className="min-w-0 flex-1">
                    {/* The part's name labels its count, so each row reads as one thing. */}
                    <QtyField
                      label={line.name}
                      value={line.qty}
                      onChange={(qty) => setDraft(setQty(draft, line.itemId, qty))}
                      min={1}
                      max={MAX_LINE_QTY}
                      testId={`${testId}.line.${line.itemId}.qty`}
                    />
                  </div>
                  <IconButton
                    icon={X}
                    label={`${tp('purchasing.form.remove')} ${line.name}`}
                    onClick={() => setDraft(removeLine(draft, line.itemId))}
                    data-testid={`${testId}.line.${line.itemId}.remove`}
                  />
                </li>
              ))}
            </ul>
          )}
        </div>

        <TextArea
          label={tp('purchasing.form.note')}
          value={draft.note}
          onChange={(event) => setDraft({ ...draft, note: event.target.value })}
          maxLength={MAX_PURCHASING_NOTE}
          rows={2}
          data-testid={`${testId}.note`}
        />
      </TaskDialog>
      {addingSupplier ? (
        <SupplierDialog
          onClose={() => setAddingSupplier(false)}
          onDone={(supplierId) => {
            setAddingSupplier(false);
            setDraft({ ...draft, supplierId });
          }}
        />
      ) : null}
    </>
  );
}

export interface ReceiveDialogProps {
  readonly order: OrderDetailRow;
  readonly onClose: () => void;
  readonly onDone: () => void;
}

/**
 * Terima barang: how many of each part came, starting at what is still to come. Once a nota photo
 * is taken it fills the window: the page beside the lines read off it (`nota-review.tsx`).
 */
/** What the receive dialog says beside its buttons: what is missing, else what is left to look at. */
function receiveDialogHint(form: ReceiveForm, reviewing: boolean): string | null {
  if (form.total === 0) return tp('purchasing.receive.nothing');
  if (!reviewing || form.nota === null) return null;
  return notaGap(form.nota.summary);
}

export function ReceiveDialog({ order, onClose, onDone }: ReceiveDialogProps): React.JSX.Element {
  const form = useReceiveForm(order, onDone);
  const lines = receiveLines(order.lines, form.counts);
  const reviewing = form.nota !== null && form.nota.pages.length > 0;
  return (
    <TaskDialog
      title={tp('purchasing.receive.title')}
      description={`${order.orderNumber} · ${order.supplierName}`}
      runner={form.runner}
      dirty={form.dirty}
      discard={discardCopy()}
      onClose={onClose}
      submitLabel={tp('purchasing.receive.save')}
      onSubmit={form.save}
      submitDisabled={form.total === 0}
      hint={receiveDialogHint(form, reviewing)}
      summary={
        reviewing ? (
          <span className="flex items-baseline gap-2">
            <span className="text-body text-text-muted">
              {tp('purchasing.receive.nota.receivedLabel')}
            </span>
            <span className="tabular text-title font-bold text-text">
              {formatMoney(receivedRp(form.counts, form.prices))}
            </span>
          </span>
        ) : undefined
      }
      size={reviewing ? 'xl' : 'md'}
      testId="purchasing.desk.receive"
    >
      {reviewing ? (
        <NotaReview
          form={form}
          nota={form.nota!}
          order={order}
          testId="purchasing.desk.receive.nota"
        />
      ) : (
        <>
          {form.nota === null ? null : (
            <Button
              label={tp('purchasing.receive.nota.take')}
              icon={Camera}
              variant="secondary"
              size="sm"
              className="self-start"
              onClick={form.nota.take}
              data-testid="purchasing.desk.receive.nota.take"
            />
          )}
          {lines.shown.map((line, index) => (
            // The count and its price side by side: the price waits until something came. Someone
            // who only counts it in sees the count alone.
            <div
              key={line.itemId}
              className={
                form.pricesShown
                  ? 'grid grid-cols-[minmax(0,1fr)_12rem] items-start gap-4'
                  : 'grid grid-cols-1'
              }
            >
              <QtyField
                label={line.name}
                value={form.counts[line.itemId] ?? 0}
                onChange={(qty) => form.setCount(line.itemId, qty)}
                max={MAX_LINE_QTY}
                autoFocus={index === 0 && form.nota === null}
                hint={receiveHint(line, form.counts[line.itemId] ?? 0)}
                testId={`purchasing.desk.receive.line.${line.itemId}`}
              />
              {form.pricesShown ? (
                <MoneyField
                  label={tp('purchasing.receive.price')}
                  prefix={tp('purchasing.desk.currency')}
                  value={parseRupiah(form.prices[line.itemId] ?? '', MAX_UNIT_COST)}
                  onChange={(price) =>
                    form.setPrice(line.itemId, price === null ? '' : String(price))
                  }
                  max={MAX_UNIT_COST}
                  disabled={(form.counts[line.itemId] ?? 0) === 0}
                  data-testid={`purchasing.desk.receive.line.${line.itemId}.price`}
                />
              ) : null}
            </div>
          ))}
          {lines.complete === null ? null : (
            <p
              className="text-small text-text-muted"
              data-testid="purchasing.desk.receive.complete"
            >
              {lines.complete}
            </p>
          )}
          <TextArea
            label={tp('purchasing.receive.note')}
            value={form.note}
            onChange={(event) => form.setNote(event.target.value)}
            maxLength={MAX_PURCHASING_NOTE}
            rows={2}
            data-testid="purchasing.desk.receive.note"
          />
        </>
      )}
    </TaskDialog>
  );
}

export interface SupplierDialogProps {
  /** The supplier being changed; absent to add one. */
  readonly supplier?: SupplierRow | undefined;
  readonly onClose: () => void;
  /** Gets what happened in words: saved, archived or back in use. */
  readonly onDone: (supplierId: string, notice: string) => void;
}

/** Add a supplier or change one: a name and the WhatsApp number orders go to. */
export function SupplierDialog({
  supplier,
  onClose,
  onDone,
}: SupplierDialogProps): React.JSX.Element {
  const {
    runner,
    name,
    setName,
    phone,
    setPhone,
    note,
    setNote,
    details,
    changed,
    save,
    archiveCopy,
  } = useSupplierForm(supplier, onDone);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [refunding, setRefunding] = useState(false);
  const credit = useSupplierCredit(supplier?.id ?? null);
  const testId = 'purchasing.desk.supplierForm';

  return (
    <>
      <TaskDialog
        title={tp(
          supplier === undefined ? 'purchasing.supplier.add' : 'purchasing.supplier.editTitle',
        )}
        runner={runner}
        dirty={changed}
        discard={discardCopy()}
        onClose={onClose}
        submitLabel={tp('purchasing.supplier.save')}
        onSubmit={() => save(supplier?.archived ?? false)}
        submitDisabled={details.name === '' || (supplier !== undefined && !changed)}
        hint={details.name === '' ? tp('purchasing.supplier.nameFirst') : null}
        // Back in use is a second way to finish; archiving is set apart in red, and asks first.
        secondary={
          supplier?.archived === true
            ? {
                label: tp('purchasing.supplier.restore'),
                onClick: () => save(false),
                // Restoring needs no change to the details, only a name to keep.
                disabled: details.name === '',
                testId: `${testId}.archive`,
              }
            : undefined
        }
        remove={
          supplier === undefined || supplier.archived
            ? undefined
            : {
                label: tp('purchasing.supplier.archive'),
                onClick: () => setConfirmArchive(true),
                disabled: details.name === '',
                testId: `${testId}.archive`,
              }
        }
        testId={testId}
      >
        <TextField
          label={tp('purchasing.supplier.name')}
          value={name}
          onChange={(event) => setName(event.target.value)}
          maxLength={MAX_SUPPLIER_NAME}
          autoFocus
          data-testid={`${testId}.name`}
        />
        <TextField
          label={tp('purchasing.supplier.phone')}
          value={phone}
          onChange={(event) => setPhone(event.target.value)}
          inputMode="tel"
          maxLength={MAX_SUPPLIER_PHONE}
          data-testid={`${testId}.phone`}
        />
        <TextArea
          label={tp('purchasing.supplier.note')}
          value={note}
          onChange={(event) => setNote(event.target.value)}
          maxLength={MAX_PURCHASING_NOTE}
          rows={2}
          data-testid={`${testId}.note`}
        />
        {credit !== null && credit > 0 ? (
          <div className="flex items-center justify-between gap-3">
            <p className="text-body text-text" data-testid={`${testId}.credit`}>
              {tp('purchasing.refund.credit', { amount: formatMoney(credit) })}
            </p>
            <Button
              label={tp('purchasing.refund.action')}
              variant="secondary"
              size="sm"
              onClick={() => setRefunding(true)}
              disabled={runner.busy}
              data-testid={`${testId}.refund`}
            />
          </div>
        ) : null}
      </TaskDialog>
      {refunding && supplier !== undefined && credit !== null ? (
        <SupplierRefundDialog
          supplier={supplier}
          credit={credit}
          onClose={() => setRefunding(false)}
          onDone={() => {
            setRefunding(false);
            onDone(supplier.id, tp('purchasing.done.supplierRefunded'));
          }}
        />
      ) : null}
      <ConfirmDialog
        open={confirmArchive}
        // Over the form it belongs to, as every confirm of a task dialog (TaskDialog's own "leave?").
        title={archiveCopy.title}
        message={archiveCopy.message}
        confirmLabel={tp('purchasing.supplier.archive')}
        cancelLabel={t('core.action.cancel')}
        closeLabel={t('core.action.close')}
        destructive
        onConfirm={() => {
          setConfirmArchive(false);
          save(true);
        }}
        onCancel={() => setConfirmArchive(false)}
        testId={`${testId}.archiveConfirm`}
      />
    </>
  );
}

type SupplierView = 'active' | 'archived';

/** The business's suppliers, the same for every store: open one to change it, or add one. */
export function SuppliersDialog({ onClose }: { readonly onClose: () => void }): React.JSX.Element {
  const [view, setView] = useState<SupplierView>('active');
  const [editing, setEditing] = useState<SupplierRow | 'new' | null>(null);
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
        open={editing === null}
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
                        onClick={() => setEditing(row)}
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
                        <ChevronRight size={16} aria-hidden className="shrink-0 text-text-muted" />
                      </button>
                    </li>
                  ))}
                </ul>
              )
            }
          </QueryPanel>
        </div>
      </Dialog>
      {editing === null ? null : (
        <SupplierDialog
          supplier={editing === 'new' ? undefined : editing}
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

/** Batalkan penerimaan: a delivery recorded by mistake, with why. It stays in the history. */
export function VoidReceiptDialog({
  order,
  receipts,
  onClose,
  onDone,
}: {
  readonly order: OrderDetailRow;
  /** The deliveries that can be voided, newest first; with more than one, the dialog asks which. */
  readonly receipts: readonly ReceiptRow[];
  readonly onClose: () => void;
  readonly onDone: () => void;
}): React.JSX.Element {
  const [chosenId, setChosenId] = useState<string | null>(
    receipts.length === 1 ? receipts[0]!.id : null,
  );
  const receipt = receipts.find((row) => row.id === chosenId) ?? null;
  const form = useVoidReceipt(order, receipt, onDone);
  const { runner, reason, setReason, save } = form;
  const testId = 'purchasing.desk.voidReceipt';
  return (
    <TaskDialog
      title={tp('purchasing.receiptVoid.title')}
      // Choosing among deliveries, each names its time and items in its row: the order alone here.
      description={receipts.length > 1 ? order.orderNumber : form.reference}
      runner={runner}
      dirty={reason.trim() !== ''}
      discard={discardCopy()}
      onClose={onClose}
      submitLabel={tp('purchasing.receiptVoid.confirm')}
      destructive
      onSubmit={save}
      submitDisabled={!form.ready}
      hint={
        form.ready
          ? null
          : tp(
              receipt === null
                ? 'purchasing.receiptVoid.pickFirst'
                : 'purchasing.bill.voidReasonFirst',
            )
      }
      // Wide enough that each delivery's items and the consequence keep one line each, so the
      // choice, the consequence and the reason fit at 1024 x 520 without scrolling.
      size={receipts.length > 1 ? 'md' : 'sm'}
      testId={testId}
    >
      {receipts.length > 1 ? (
        <ChoiceList
          label={tp('purchasing.receiptVoid.which')}
          options={receipts.map((row) => ({
            value: row.id,
            label: receiptChoiceLabel(row),
            detail: receiptItemsLine(row),
          }))}
          value={chosenId}
          onChange={setChosenId}
          testId={`${testId}.choice`}
          testIdPerOption
        />
      ) : null}
      {receipt === null ? null : (
        <>
          {receipts.length > 1 ? null : <p className="text-body text-text">{form.summary}</p>}
          <p className="text-body text-text-muted">{form.consequence}</p>
        </>
      )}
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
