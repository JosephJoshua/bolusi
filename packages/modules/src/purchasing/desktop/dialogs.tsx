// Buying's tasks on the counter PC, each a dialog over the orders: write or finish an order, receive
// what came, and keep the suppliers. The rules and the form's state are the phone's (`order-form`).
import { formatMoney, t } from '@bolusi/i18n';
import {
  Banner,
  Button,
  ChoiceList,
  ConfirmDialog,
  IconButton,
  Segmented,
  TextArea,
  TextField,
} from '@bolusi/ui-web';
import { Camera, Plus, X } from 'lucide-react';
import { useState } from 'react';

import { SpendWarningNote } from '../../money/desktop/SpendWarningNote.js';
import { draftOrders, useOrderSpendWarning } from '../order-spend.js';
import { QueryPanel, TaskDialog, type DiscardCopy } from '../../screen-kit/desktop/index.js';
import { INVENTORY_PERMISSION, MAX_UNIT_COST } from '../../inventory/constants.js';
import { PartDialog } from '../../inventory/desktop/dialogs.js';
import { useInventoryRuntime } from '../../inventory/runtime.js';
import { QtyField } from '../../inventory/desktop/fields.js';
import { MoneyField } from '../../screen-kit/desktop/money-field.js';
import { PickList } from '../../screen-kit/desktop/pick-list.js';
import { NotaOrderDialog } from './NotaOrderDialog.js';
import { FaultyNote } from './FaultyNote.js';
import { NotaReview } from './nota-review.js';
import { PartSearch } from '../../inventory/desktop/PartSearch.js';
import { useSaveOrder, useSupplierForm, useVoidReceipt } from '../actions.js';
import { MAX_WARRANTY_DAYS } from '../claims/claimable.js';
import {
  MAX_LINE_QTY,
  MAX_PURCHASING_NOTE,
  MAX_SUPPLIER_NAME,
  MAX_SUPPLIER_PHONE,
} from '../constants.js';
import { tp } from '../i18n.js';
import { fillOrderFromNota, useNotaOrderOffered } from '../nota-order-fill.js';
import {
  EMPTY_ORDER,
  addLine,
  canSave,
  linePieces,
  orderMissing,
  draftChanged,
  draftOf,
  fromNota,
  receiptChoiceLabel,
  receiptItemsLine,
  receiveHint,
  receiveLines,
  removeLine,
  setLineUnit,
  setQty,
  lineQtyLabel,
  linePiecesText,
  lineUnits,
  supplierOptions,
  type OrderDraft,
} from '../order-form.js';
import { entryDiscardCopy } from '../../screen-kit/discard-copy.js';
import { useOftenFaulty } from '../often-faulty.js';
import type { OrderDetailRow, ReceiptRow, SupplierRow } from '../queries.js';
import { notaGap, receivedRp, useReceiveForm, type ReceiveForm } from '../receive-form.js';
import { usePurchasingQuery } from '../runtime.js';
import { parseRupiah } from '../../shared/rupiah.js';

function orderDiscardCopy(): DiscardCopy {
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
  /** Saved: placed, or kept as a draft; `receive` when it was read from a nota and goes on to Terima barang. */
  readonly onDone: (orderId: string, placed: boolean, receive: boolean) => void;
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
  const start = order === undefined ? (filled ?? EMPTY_ORDER) : draftOf(order);
  const [draft, setDraft] = useState<OrderDraft>(start);
  const { runner, save: saveOrder } = useSaveOrder(order?.id, (orderId, placed) =>
    onDone(orderId, placed, placed && fromNota(draft)),
  );
  const [addingSupplier, setAddingSupplier] = useState(false);
  // A part searched for and not on the list yet: added to it here, then to the order.
  const [addingPart, setAddingPart] = useState<string | null>(null);
  const [readingNota, setReadingNota] = useState(false);
  // Offered on a new order only: a draft was typed before its goods came.
  const notaOffered = useNotaOrderOffered() && order === undefined;
  const nota = fromNota(draft);
  const addsParts = useInventoryRuntime().hasPermission(INVENTORY_PERMISSION.manageItems);
  const [reloadNonce, setReloadNonce] = useState(0);
  const testId = 'purchasing.desk.form';
  const suppliers = usePurchasingQuery(
    async (rt) => (await rt.query('listSuppliers', { text: '', includeArchived: false })).rows,
    `desk.form.suppliers:${String(reloadNonce)}`,
  );

  const oftenFaulty = useOftenFaulty();
  const save = (place: boolean): void => saveOrder(draft, place);
  const ready = canSave(draft);
  const missing = orderMissing(draft);
  const spendWarning = useOrderSpendWarning(
    draftOrders(
      draft.supplierId,
      draft.lines.map((line) => ({ itemId: line.itemId, qty: linePieces(line) })),
    ),
  );

  return (
    <>
      <TaskDialog
        title={tp(order === undefined ? 'purchasing.form.newTitle' : 'purchasing.form.editTitle')}
        description={order?.orderNumber}
        runner={runner}
        dirty={draftChanged(draft, start)}
        discard={orderDiscardCopy()}
        onClose={onClose}
        // Goods on a nota are already here: the order is placed and goes straight to Terima barang.
        submitLabel={tp(nota ? 'purchasing.notaOrder.place' : 'purchasing.action.place')}
        onSubmit={() => save(true)}
        submitDisabled={!ready}
        hint={missing === null ? (spendWarning?.hint ?? null) : tp(missing)}
        secondary={
          nota
            ? undefined
            : {
                label: tp('purchasing.action.saveDraft'),
                onClick: () => save(false),
                testId: `${testId}.saveDraft`,
              }
        }
        size="lg"
        testId={testId}
      >
        {notaOffered ? (
          <div className="flex flex-wrap items-center gap-3">
            <Button
              label={tp('purchasing.receive.nota.take')}
              icon={Camera}
              variant="secondary"
              size="sm"
              onClick={() => setReadingNota(true)}
              data-testid={`${testId}.fromNota`}
            />
            {nota ? (
              <p className="text-small text-text-muted" data-testid={`${testId}.notaKept`}>
                {tp('purchasing.notaOrder.kept', { count: draft.notaPhotos?.length ?? 0 })}
              </p>
            ) : null}
          </div>
        ) : null}
        <div>
          <div className="mb-2 flex items-center justify-between gap-2">
            <p className="text-small font-semibold text-text">{tp('purchasing.form.supplier')}</p>
            <Button
              edge="end"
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
          <div className="mt-2 empty:hidden">
            <FaultyNote
              note={oftenFaulty.supplier(draft.supplierId)}
              testId={`${testId}.supplier.faulty`}
            />
          </div>
        </div>

        <div role="group" aria-label={tp('purchasing.order.lines')}>
          <p className="mb-2 text-small font-semibold text-text">{tp('purchasing.order.lines')}</p>
          <PartSearch
            owner="own"
            label={tp('purchasing.form.addPart')}
            picked={new Set(draft.lines.map((line) => line.itemId))}
            onPick={(item) => setDraft(addLine(draft, item))}
            onAddNew={addsParts ? setAddingPart : undefined}
            testId={`${testId}.part`}
          />
          {draft.lines.length === 0 ? (
            <p className="mt-3 text-body text-text-muted">{tp('purchasing.form.noParts')}</p>
          ) : (
            <ul className="mt-3 flex flex-col" data-testid={`${testId}.lines`}>
              {draft.lines.map((line) => {
                const units = lineUnits(line);
                const pieces = linePiecesText(line);
                return (
                  <li
                    key={line.itemId}
                    className="flex flex-col gap-2 border-b border-border py-3 last:border-b-0"
                    data-testid={`${testId}.line.${line.itemId}`}
                  >
                    <div className="flex items-end gap-2">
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
                    </div>
                    <FaultyNote
                      note={oftenFaulty.item(line.itemId)}
                      testId={`${testId}.line.${line.itemId}.faulty`}
                    />
                    {units.length === 0 ? null : (
                      // Pieces or the supplier's pack, with what the count comes to beside it.
                      <div className="flex flex-wrap items-center gap-3">
                        <Segmented
                          label={lineQtyLabel(line)}
                          options={units}
                          value={line.inPacks ? 'pack' : 'piece'}
                          onChange={(unit) =>
                            setDraft(setLineUnit(draft, line.itemId, unit === 'pack'))
                          }
                          size="sm"
                          testId={`${testId}.line.${line.itemId}.unit`}
                        />
                        {pieces === null ? null : (
                          <span
                            className="tabular text-small text-text-muted"
                            data-testid={`${testId}.line.${line.itemId}.pieces`}
                          >
                            {pieces}
                          </span>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {spendWarning === null ? null : (
          <SpendWarningNote warning={spendWarning} testId={`${testId}.spend`} />
        )}
        <TextArea
          label={tp('purchasing.form.note')}
          value={draft.note}
          onChange={(event) => setDraft({ ...draft, note: event.target.value })}
          maxLength={MAX_PURCHASING_NOTE}
          rows={2}
          data-testid={`${testId}.note`}
        />
      </TaskDialog>
      {readingNota ? (
        <NotaOrderDialog
          supplierId={draft.supplierId}
          onClose={() => setReadingNota(false)}
          onDone={(read) => {
            setReadingNota(false);
            setDraft((now) => fillOrderFromNota(now, read));
          }}
        />
      ) : null}
      {addingSupplier ? (
        <SupplierDialog
          onClose={() => setAddingSupplier(false)}
          onDone={(supplierId) => {
            setAddingSupplier(false);
            setDraft({ ...draft, supplierId });
          }}
        />
      ) : null}
      {addingPart === null ? null : (
        <PartDialog
          name={addingPart}
          onClose={() => setAddingPart(null)}
          onDone={(itemId, name) => {
            setAddingPart(null);
            setDraft((now) => addLine(now, { id: itemId, name, pack: null }));
          }}
        />
      )}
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
  if (form.odd.message !== null) return form.odd.message;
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
      discard={entryDiscardCopy()}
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
                  hint={form.odd.noteOf(line.itemId) ?? undefined}
                  hintTone="warning"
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
  readonly onDone: (supplierId: string, notice: string, archived: boolean) => void;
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
    nameTaken,
    phone,
    setPhone,
    note,
    setNote,
    details,
    warranty,
    changed,
    save,
    archiveCopy,
  } = useSupplierForm(supplier, onDone);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const testId = 'purchasing.desk.supplierForm';

  return (
    <>
      <TaskDialog
        title={tp(
          supplier === undefined ? 'purchasing.supplier.add' : 'purchasing.supplier.editTitle',
        )}
        runner={runner}
        dirty={changed}
        discard={entryDiscardCopy()}
        onClose={onClose}
        submitLabel={tp('purchasing.supplier.save')}
        onSubmit={() => save(supplier?.archived ?? false)}
        submitDisabled={
          details.name === '' || (supplier !== undefined && !changed) || warranty?.invalid === true
        }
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
          error={nameTaken}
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
        {warranty === null ? null : (
          <TextField
            label={tp('purchasing.supplier.warranty')}
            value={warranty.text}
            onChange={(event) => warranty.setText(event.target.value)}
            inputMode="numeric"
            placeholder={tp('purchasing.supplier.warrantyNone')}
            error={
              warranty.invalid
                ? tp('purchasing.supplier.warrantyTooLong', { max: MAX_WARRANTY_DAYS })
                : undefined
            }
            data-testid={`${testId}.warranty`}
          />
        )}
        <TextArea
          label={tp('purchasing.supplier.note')}
          value={note}
          onChange={(event) => setNote(event.target.value)}
          maxLength={MAX_PURCHASING_NOTE}
          rows={2}
          data-testid={`${testId}.note`}
        />
      </TaskDialog>
      <ConfirmDialog
        open={confirmArchive}
        // Over the form it belongs to, as every confirm of a task dialog (TaskDialog's own "leave?").
        title={archiveCopy.title}
        message={archiveCopy.message}
        confirmLabel={tp('purchasing.supplier.archive')}
        cancelLabel={t('core.action.back')}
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

/** Batalkan penerimaan: a delivery recorded by mistake, with why. It stays in the history. */
export function VoidReceiptDialog({
  order,
  receipts,
  onClose,
  onDone,
}: {
  readonly order: OrderDetailRow;
  /** The deliveries that stand, newest first; with more than one, the dialog asks which. */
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
  const stuck = form.blocked && receipts.length === 1;
  const testId = 'purchasing.desk.voidReceipt';
  return (
    <TaskDialog
      title={tp('purchasing.receiptVoid.title')}
      // Choosing among deliveries, each names its time and items in its row: the order alone here.
      description={receipts.length > 1 ? order.orderNumber : form.reference}
      runner={runner}
      dirty={reason.trim() !== ''}
      discard={entryDiscardCopy()}
      onClose={onClose}
      // The only delivery cannot be voided: there is nothing to press but the way back.
      nothingToKeep={stuck}
      submitLabel={stuck ? t('core.action.back') : tp('purchasing.receiptVoid.confirm')}
      destructive={!stuck}
      onSubmit={stuck ? onClose : save}
      submitDisabled={!stuck && !form.ready}
      hint={
        form.ready || form.blocked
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
          {form.blocked ? (
            <Banner tone="warning" message={form.consequence} />
          ) : (
            <p className="text-body text-text-muted">{form.consequence}</p>
          )}
        </>
      )}
      {form.blocked ? null : (
        <TextArea
          label={tp('purchasing.bill.voidReason')}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          maxLength={MAX_PURCHASING_NOTE}
          rows={2}
          data-testid={`${testId}.reason`}
        />
      )}
    </TaskDialog>
  );
}
