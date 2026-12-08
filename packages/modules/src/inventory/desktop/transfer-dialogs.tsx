// Kiriman's tasks on the counter PC, each a dialog: send parts to another store, receive what came,
// and settle what a transfer left open. The forms' state and checks are the phone's (transfers/form).
import { formatDateTime } from '@bolusi/i18n';
import { IconButton, TextArea } from '@bolusi/ui-web';
import { X } from 'lucide-react';
import { useState } from 'react';

import { TaskDialog, type DiscardCopy } from '../../screen-kit/desktop/index.js';
import { PickList } from '../../screen-kit/desktop/pick-list.js';
import { MAX_MOVEMENT_QTY } from '../constants.js';
import { ti } from '../i18n.js';
import { overStockHint } from '../take-part.js';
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
  receivableLines,
  removeSendLine,
  sendChanged,
  setSendQty,
  settleLines,
  stillToCome,
  storeOptions,
  type SendDraft,
} from '../transfers/form.js';
import { MAX_TRANSFER_NOTE } from '../transfers/operations.js';
import type { TransferArrivalRow, TransferDetailRow } from '../transfers/queries.js';
import { useStores } from '../transfers/stores.js';
import { QtyField } from './fields.js';
import { receiveCaption } from '../transfers/view.js';
import { PartSearch } from './PartSearch.js';

function discardCopy(): DiscardCopy {
  return {
    title: ti('inventory.transfer.discard.title'),
    message: ti('inventory.transfer.discard.message'),
    confirm: ti('inventory.discard.confirm'),
    keep: ti('inventory.discard.keep'),
  };
}

export interface SendDialogProps {
  readonly onClose: () => void;
  readonly onDone: (transferId: string) => void;
}

/** Kirim sparepart: the store it goes to, the parts and how many, and a note for that store. */
export function SendDialog({ onClose, onDone }: SendDialogProps): React.JSX.Element {
  const { runner, send: sendDraft } = useSendTransfer(onDone);
  const stores = useStores();
  const [draft, setDraft] = useState<SendDraft>(EMPTY_SEND);
  const testId = 'inventory.desk.send';
  const ready = canSend(draft);
  const send = (): void => sendDraft(draft);
  return (
    <TaskDialog
      title={ti('inventory.transfer.form.title')}
      runner={runner}
      dirty={sendChanged(draft)}
      discard={discardCopy()}
      onClose={onClose}
      submitLabel={ti('inventory.transfer.form.send')}
      onSubmit={send}
      submitDisabled={!ready}
      hint={
        ready ? ti('inventory.transfer.form.stockLeaves') : ti('inventory.transfer.form.pickFirst')
      }
      size="lg"
      testId={testId}
    >
      <div>
        <p className="mb-2 text-small font-semibold text-text">
          {ti('inventory.transfer.form.store')}
        </p>
        {stores.length === 0 ? (
          <p className="text-body text-text-muted">{ti('inventory.transfer.form.noStores')}</p>
        ) : (
          <PickList
            options={storeOptions(stores)}
            value={draft.toStoreId}
            onChange={(toStoreId) => setDraft({ ...draft, toStoreId })}
            label={ti('inventory.transfer.form.store')}
            searchHint={ti('inventory.transfer.form.storeSearchHint')}
            testId={`${testId}.store`}
          />
        )}
      </div>

      <div role="group" aria-label={ti('inventory.transfer.form.lines')}>
        <p className="mb-2 text-small font-semibold text-text">
          {ti('inventory.transfer.form.lines')}
        </p>
        <PartSearch
          label={ti('inventory.transfer.form.addPart')}
          picked={new Set(draft.lines.map((line) => line.itemId))}
          onPick={(item) => setDraft(addSendLine(draft, item))}
          testId={`${testId}.part`}
        />
        {draft.lines.length === 0 ? (
          <p className="mt-3 text-body text-text-muted">{ti('inventory.transfer.form.noParts')}</p>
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
                    onChange={(qty) => setDraft(setSendQty(draft, line.itemId, qty))}
                    min={1}
                    max={MAX_MOVEMENT_QTY}
                    hint={overStockHint(line, line.qty) ?? undefined}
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
            ))}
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

/** Terima kiriman: how many of each part came, starting at what is still to come. */
export function ReceiveTransferDialog({
  transfer,
  onClose,
  onDone,
}: TransferTaskProps): React.JSX.Element {
  const { runner, counts, setCount, note, setNote, total, dirty, save } = useReceiveTransfer(
    transfer,
    onDone,
  );
  const testId = 'inventory.desk.receiveTransfer';
  return (
    <TaskDialog
      title={ti('inventory.transfer.receive.title')}
      description={transfer.transferNumber}
      runner={runner}
      dirty={dirty}
      discard={discardCopy()}
      onClose={onClose}
      submitLabel={ti('inventory.transfer.receive.save')}
      onSubmit={save}
      submitDisabled={total === 0}
      hint={total === 0 ? ti('inventory.transfer.receive.nothing') : null}
      size="md"
      testId={testId}
    >
      {receivableLines(transfer).map((line, index) => {
        const toCome = stillToCome(line);
        const count = counts[line.itemId] ?? 0;
        return (
          <QtyField
            key={line.itemId}
            label={line.name}
            value={count}
            onChange={(qty) => setCount(line.itemId, qty)}
            max={toCome}
            autoFocus={index === 0}
            hint={receiveCaption(line, count)}
            testId={`${testId}.line.${line.itemId}`}
          />
        );
      })}
      <TextArea
        label={ti('inventory.transfer.receive.note')}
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
      title={ti('inventory.transfer.settle.title')}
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
      {settleLines(transfer).map((line) => {
        const open = over ? -line.missing : line.missing;
        const back = counts.back[line.itemId] ?? 0;
        const lost = counts.lost[line.itemId] ?? 0;
        return (
          <div
            key={line.itemId}
            role="group"
            aria-label={line.name}
            className="flex flex-col gap-2 border-b border-border pb-4 last:border-b-0"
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
                hint={ti('inventory.transfer.settle.overCaption')}
                testId={`${testId}.line.${line.itemId}.arrived`}
              />
            ) : (
              <div className="grid grid-cols-2 gap-3">
                <QtyField
                  label={ti('inventory.transfer.settle.back')}
                  value={back}
                  onChange={(qty) => set('back', line.itemId, qty)}
                  max={open - lost}
                  testId={`${testId}.line.${line.itemId}.back`}
                />
                <QtyField
                  label={ti('inventory.transfer.settle.lost')}
                  value={lost}
                  onChange={(qty) => set('lost', line.itemId, qty)}
                  max={open - back}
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
  const { runner, reason, setReason, summary, save } = useVoidArrival(transfer, arrival, onDone);
  const testId = 'inventory.desk.voidArrival';
  return (
    <TaskDialog
      title={ti('inventory.transfer.voidArrival.title')}
      description={`${transfer.transferNumber} · ${formatDateTime(arrival.at)}`}
      runner={runner}
      dirty={reason.trim() !== ''}
      discard={discardCopy()}
      onClose={onClose}
      submitLabel={ti('inventory.transfer.voidArrival.confirm')}
      destructive
      onSubmit={save}
      submitDisabled={reason.trim() === ''}
      hint={reason.trim() === '' ? ti('inventory.transfer.voidArrival.reasonFirst') : null}
      size="sm"
      testId={testId}
    >
      <p className="text-body text-text">{summary}</p>
      <p className="text-body text-text-muted">{ti('inventory.transfer.voidArrival.hint')}</p>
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
