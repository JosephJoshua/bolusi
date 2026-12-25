// Kiriman's tasks on the counter PC, each a dialog: send parts to another store, receive what came,
// and settle what a transfer left open. The forms' state and checks are the phone's (transfers/form).
import { Button, IconButton, TextArea } from '@bolusi/ui-web';
import { X } from 'lucide-react';
import { Fragment, useState } from 'react';

import { TaskDialog, type DiscardCopy } from '../../screen-kit/desktop/index.js';
import { PickList } from '../../screen-kit/desktop/pick-list.js';
import { MAX_MOVEMENT_QTY } from '../constants.js';
import { ti, type InventoryKey } from '../i18n.js';
import {
  useReceiveTransfer,
  useSendTransfer,
  useSettleTransfer,
  useVoidArrival,
} from '../transfers/actions.js';
import {
  EMPTY_SEND,
  addSendLine,
  canSend,
  placeWord,
  receivableLines,
  removeSendLine,
  sendChanged,
  sendStores,
  setSendQty,
  settleLines,
  settleOpen,
  settleTitle,
  storeName,
  storeOptions,
  type SendDraft,
} from '../transfers/form.js';
import {
  answersLine,
  sendBlocker,
  sendConsequence,
  sendLineCaption,
  useAskedStoreStock,
  useAskStock,
  useFillFromLow,
} from '../transfers/request-forms.js';
import { MAX_TRANSFER_NOTE } from '../transfers/operations.js';
import type { TransferArrivalRow, TransferDetailRow } from '../transfers/queries.js';
import { stillToCome } from '../transfers/state.js';
import { useStores } from '../transfers/stores.js';
import { DamageSlot } from './DecideBroken.js';
import { QtyField } from './fields.js';
import { brokenCaption, overSettleCaption, receiveCaption } from '../transfers/view.js';
import { PartSearch } from './PartSearch.js';

function discardCopy(asking = false): DiscardCopy {
  return {
    title: ti(asking ? 'inventory.request.discard.title' : 'inventory.transfer.discard.title'),
    message: ti(
      asking ? 'inventory.request.discard.message' : 'inventory.transfer.discard.message',
    ),
    confirm: ti('inventory.discard.confirm'),
    keep: ti('inventory.discard.keep'),
  };
}

export interface SendDialogProps {
  readonly onClose: () => void;
  /** Gets the new transfer's id, or as "Minta barang" the new request's. */
  readonly onDone: (id: string) => void;
  /** Sending parts (the default), or asking another store for them. */
  readonly mode?: 'send' | 'ask' | undefined;
  /** What the form opens with: a send answering a request comes filled from it. */
  readonly start?: SendDraft | undefined;
}

/**
 * Kirim barang: the store it goes to, the parts and how many, and a note for that store. As
 * "Minta barang" the same form asks another store for parts, and can fill itself from Perlu dipesan.
 */
export function SendDialog({
  onClose,
  onDone,
  mode = 'send',
  start = EMPTY_SEND,
}: SendDialogProps): React.JSX.Element {
  const asking = mode === 'ask';
  const sending = useSendTransfer(onDone);
  const askingStock = useAskStock(onDone);
  const runner = asking ? askingStock.runner : sending.runner;
  const low = useFillFromLow();
  const stores = useStores();
  const [draft, setDraft] = useState<SendDraft>(start);
  const askedStock = useAskedStoreStock(draft, asking);
  const testId = asking ? 'inventory.desk.ask' : 'inventory.desk.send';
  const ready = canSend(draft);
  const answering = draft.requestId !== null;
  const rusak = draft.place === 'rusak';
  const send = (): void => (asking ? askingStock.ask(draft) : sending.send(draft));
  return (
    <TaskDialog
      title={ti(
        asking
          ? 'inventory.request.form.title'
          : rusak
            ? 'inventory.transfer.rusak.title'
            : 'inventory.transfer.form.title',
      )}
      runner={runner}
      dirty={
        answering || rusak ? JSON.stringify(draft) !== JSON.stringify(start) : sendChanged(draft)
      }
      discard={discardCopy(asking)}
      onClose={onClose}
      submitLabel={ti(asking ? 'inventory.request.form.send' : 'inventory.transfer.form.send')}
      onSubmit={send}
      submitDisabled={!ready || low.busy}
      hint={sendBlocker(draft, asking) ?? sendConsequence(draft, asking, stores)}
      size="lg"
      testId={testId}
    >
      {answering ? (
        <p className="text-body font-semibold text-text" data-testid={`${testId}.answers`}>
          {answersLine(draft, stores)}
        </p>
      ) : (
        <div>
          <p className="mb-2 text-small font-semibold text-text">
            {ti(asking ? 'inventory.request.form.store' : 'inventory.transfer.form.store')}
          </p>
          {stores.length === 0 ? (
            <p className="text-body text-text-muted">{ti('inventory.transfer.form.noStores')}</p>
          ) : (
            <PickList
              options={storeOptions(sendStores(draft, stores))}
              value={draft.toStoreId}
              onChange={(toStoreId) => setDraft({ ...draft, toStoreId })}
              label={ti(asking ? 'inventory.request.form.store' : 'inventory.transfer.form.store')}
              searchHint={ti('inventory.transfer.form.storeSearchHint')}
              testId={`${testId}.store`}
            />
          )}
        </div>
      )}

      <div role="group" aria-label={ti('inventory.transfer.form.lines')}>
        <div className="mb-2 flex items-center justify-between gap-3">
          <p className="text-small font-semibold text-text">
            {ti('inventory.transfer.form.lines')}
          </p>
          {asking ? (
            <Button
              label={ti('inventory.request.form.fillLow')}
              variant="text"
              size="sm"
              className="-my-1"
              onClick={() => low.fill(draft, setDraft)}
              disabled={low.busy}
              data-testid={`${testId}.fillLow`}
            />
          ) : null}
        </div>
        {/* Answering a request gives only what was asked: no other part can be added. */}
        {answering ? null : (
          <PartSearch
            label={ti('inventory.transfer.form.addPart')}
            picked={new Set(draft.lines.map((line) => line.itemId))}
            onPick={(item) => setDraft(addSendLine(draft, item))}
            from={draft.place}
            testId={`${testId}.part`}
          />
        )}
        {draft.lines.length === 0 ? (
          <p className="mt-3 text-body text-text-muted">{ti('inventory.transfer.form.noParts')}</p>
        ) : (
          <ul className="mt-3 flex flex-col" data-testid={`${testId}.lines`}>
            {draft.lines.map((line) => {
              const caption = sendLineCaption(line, asking, askedStock, rusak);
              return (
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
                      onChange={(qty) => setDraft(setSendQty(draft, line.itemId, qty))}
                      min={1}
                      max={rusak ? line.onHand : MAX_MOVEMENT_QTY}
                      hint={caption?.text}
                      hintTone={caption?.warning === true ? 'warning' : 'muted'}
                      testId={`${testId}.line.${line.itemId}.qty`}
                    />
                  </div>
                  <IconButton
                    icon={X}
                    label={`${ti('inventory.transfer.form.remove')} ${line.name}`}
                    onClick={() => setDraft(removeSendLine(draft, line.itemId))}
                    data-testid={`${testId}.line.${line.itemId}.remove`}
                  />
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <TextArea
        label={ti('inventory.transfer.form.note')}
        value={draft.note}
        onChange={(event) => setDraft({ ...draft, note: event.target.value })}
        maxLength={MAX_TRANSFER_NOTE}
        rows={2}
        data-testid={`${testId}.note`}
      />
    </TaskDialog>
  );
}

export interface TransferTaskProps {
  readonly transfer: TransferDetailRow;
  readonly onClose: () => void;
  readonly onDone: () => void;
}

/**
 * Terima kiriman: how many of each part came, starting at what is still awaited, and with "Ada yang
 * rusak" how many of those are broken, reported to the sending store with a photo.
 */
export function ReceiveTransferDialog({
  transfer,
  onClose,
  onDone,
}: Omit<TransferTaskProps, 'onDone'> & {
  /** Gets what the save did, to say on the transfer. */
  readonly onDone: (said: InventoryKey) => void;
}): React.JSX.Element {
  const { runner, counts, setCount, broken, note, setNote, problem, saveLabel, dirty, save } =
    useReceiveTransfer(transfer, onDone);
  const stores = useStores();
  const testId = 'inventory.desk.receiveTransfer';
  return (
    <TaskDialog
      title={ti('inventory.transfer.receive.title')}
      description={transfer.transferNumber}
      runner={runner}
      dirty={dirty}
      discard={discardCopy()}
      onClose={onClose}
      submitLabel={saveLabel}
      onSubmit={save}
      submitDisabled={problem !== null}
      hint={
        problem === null
          ? null
          : ti(
              problem === 'needPhoto'
                ? 'inventory.transfer.broken.needPhoto'
                : 'inventory.transfer.receive.nothing',
            )
      }
      size="md"
      testId={testId}
    >
      {receivableLines(transfer).map((line, index) => {
        const toCome = stillToCome(line);
        const count = counts[line.itemId] ?? 0;
        const split = broken !== null && broken.shown;
        const came = (
          <QtyField
            label={split ? ti('inventory.transfer.receive.arrived') : line.name}
            value={count}
            onChange={(qty) => setCount(line.itemId, qty)}
            max={toCome}
            autoFocus={index === 0}
            hint={receiveCaption(line, count)}
            testId={`${testId}.line.${line.itemId}`}
          />
        );
        return broken === null || !broken.shown ? (
          <Fragment key={line.itemId}>{came}</Fragment>
        ) : (
          <div key={line.itemId} className="grid grid-cols-2 items-start gap-x-3 gap-y-1">
            <p className="col-span-2 text-body font-semibold text-text">{line.name}</p>
            {came}
            <QtyField
              label={ti('inventory.transfer.broken.qty')}
              value={broken.of(line.itemId)}
              onChange={(qty) => broken.set(line.itemId, qty)}
              max={count}
              hint={brokenCaption(count, broken.of(line.itemId))}
              testId={`${testId}.line.${line.itemId}.broken`}
            />
          </div>
        );
      })}
      {broken === null ? null : (
        <div className="flex flex-col items-start gap-3">
          <Button
            label={ti(
              broken.shown ? 'inventory.transfer.broken.remove' : 'inventory.transfer.broken.add',
            )}
            variant="text"
            size="sm"
            className="-ml-2"
            onClick={broken.shown ? broken.hide : broken.show}
            data-testid={`${testId}.broken`}
          />
          {broken.shown ? (
            <div className="mt-2 flex items-start gap-4">
              <DamageSlot
                photo={broken.photo}
                onCapture={broken.takePhoto}
                testId={`${testId}.broken.photo`}
              />
              <p className="min-w-0 flex-1 text-small text-text-muted">
                {ti('inventory.transfer.broken.hint', {
                  store: storeName(stores, transfer.fromStoreId),
                })}
              </p>
            </div>
          ) : null}
        </div>
      )}
      <TextArea
        label={ti(
          broken !== null && broken.total > 0
            ? 'inventory.transfer.broken.note'
            : 'inventory.transfer.receive.note',
        )}
        value={note}
        onChange={(event) => setNote(event.target.value)}
        maxLength={MAX_TRANSFER_NOTE}
        rows={2}
        data-testid={`${testId}.note`}
      />
    </TaskDialog>
  );
}

/**
 * Selesaikan kiriman: parts that never arrived go back on this store's shelf or are written off
 * with a reason; parts the other store recorded beyond what was sent are settled as arrived.
 */
export function SettleDialog({ transfer, onClose, onDone }: TransferTaskProps): React.JSX.Element {
  const { runner, counts, set, reason, setReason, over, problem, writesOff, dirty, save } =
    useSettleTransfer(transfer, onDone);
  const testId = 'inventory.desk.settle';
  return (
    <TaskDialog
      title={settleTitle(over)}
      description={transfer.transferNumber}
      runner={runner}
      dirty={dirty}
      discard={discardCopy()}
      onClose={onClose}
      submitLabel={ti('inventory.transfer.settle.save')}
      onSubmit={save}
      submitDisabled={problem !== null}
      hint={
        problem === null
          ? null
          : ti(
              problem === 'nothing'
                ? 'inventory.transfer.settle.nothing'
                : problem === 'tooMany'
                  ? 'inventory.transfer.settle.tooMany'
                  : 'inventory.transfer.settle.needReason',
            )
      }
      size="md"
      testId={testId}
    >
      {settleLines(transfer).map((line, at, all) => {
        const open = settleOpen(line);
        const back = counts.back[line.itemId] ?? 0;
        const lost = counts.lost[line.itemId] ?? 0;
        return (
          <div
            key={line.itemId}
            role="group"
            aria-label={line.name}
            className={`flex flex-col gap-2 ${at === all.length - 1 ? '' : 'border-b border-border pb-4'}`}
            data-testid={`${testId}.line.${line.itemId}`}
          >
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="min-w-0 text-body font-semibold text-text">{line.name}</span>
              <span className="tabular text-small text-warning">
                {ti(over ? 'inventory.transfer.settle.over' : 'inventory.transfer.settle.open', {
                  count: open,
                })}
              </span>
            </div>
            {over ? (
              <QtyField
                label={ti('inventory.transfer.settle.arrived')}
                value={counts.arrived[line.itemId] ?? 0}
                onChange={(qty) => set('arrived', line.itemId, qty)}
                max={open}
                hint={overSettleCaption(line, counts.arrived[line.itemId] ?? 0, transfer.place)}
                testId={`${testId}.line.${line.itemId}.arrived`}
              />
            ) : (
              <div className="grid grid-cols-2 gap-3">
                <QtyField
                  label={ti('inventory.transfer.settle.back', {
                    place: placeWord(transfer.place),
                  })}
                  value={back}
                  onChange={(qty) => set('back', line.itemId, qty)}
                  max={open}
                  testId={`${testId}.line.${line.itemId}.back`}
                />
                <QtyField
                  label={ti('inventory.transfer.settle.lost')}
                  value={lost}
                  onChange={(qty) => set('lost', line.itemId, qty)}
                  max={open}
                  testId={`${testId}.line.${line.itemId}.lost`}
                />
              </div>
            )}
          </div>
        );
      })}
      {/* Asked for only once something is written off: the reason is for the write-off. */}
      {over || !writesOff ? null : (
        <TextArea
          label={ti('inventory.transfer.settle.reason')}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          maxLength={MAX_TRANSFER_NOTE}
          rows={2}
          data-testid={`${testId}.reason`}
        />
      )}
    </TaskDialog>
  );
}

/** Batalkan penerimaan: an arrival recorded by mistake, with why. It stays in the history. */
export function VoidArrivalDialog({
  transfer,
  arrival,
  onClose,
  onDone,
}: TransferTaskProps & { readonly arrival: TransferArrivalRow }): React.JSX.Element {
  const form = useVoidArrival(transfer, arrival, onDone);
  const { runner, reason, setReason, save } = form;
  const testId = 'inventory.desk.voidArrival';
  return (
    <TaskDialog
      title={ti('inventory.transfer.voidArrival.title')}
      description={form.reference}
      runner={runner}
      dirty={reason.trim() !== ''}
      discard={discardCopy()}
      onClose={onClose}
      submitLabel={ti('inventory.transfer.voidArrival.confirm')}
      destructive
      onSubmit={save}
      submitDisabled={!form.ready}
      hint={form.ready ? null : ti('inventory.transfer.voidArrival.reasonFirst')}
      size="sm"
      testId={testId}
    >
      <p className="text-body text-text">{form.summary}</p>
      <p className="text-body text-text-muted">{form.consequence}</p>
      <TextArea
        label={ti('inventory.transfer.voidArrival.reason')}
        value={reason}
        onChange={(event) => setReason(event.target.value)}
        maxLength={MAX_TRANSFER_NOTE}
        rows={2}
        data-testid={`${testId}.reason`}
      />
    </TaskDialog>
  );
}
