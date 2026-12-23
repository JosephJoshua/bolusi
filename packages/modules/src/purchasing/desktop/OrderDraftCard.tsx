// A supplier order Tanya AI filled in, checked and placed inside the chat (PC).
import { IconButton } from '@bolusi/ui-web';
import { Send, Trash2 } from 'lucide-react';

import { QtyField } from '../../inventory/desktop/fields.js';
import { DraftCard } from '../../screen-kit/desktop/draft-card.js';
import { PickList } from '../../screen-kit/desktop/pick-list.js';
import { MAX_LINE_QTY } from '../constants.js';
import { tp } from '../i18n.js';
import { FaultyNote } from './FaultyNote.js';
import {
  draftLineText,
  draftedText,
  leftOut,
  useDraftedOrder,
  useOrderDraftCard,
  useOrderDraftForm,
  useSavedOrder,
  type OrderDraftInput,
} from '../order-draft.js';
import { removeLine, setQty, supplierOptions, type OrderDraft } from '../order-form.js';

import type { OrderDetailRow } from '../queries.js';
import { sendToSupplier } from './send-message.js';

const TEST_ID = 'purchasing.desk.draft';

export interface OrderDraftCardProps {
  readonly draft: OrderDraftInput;
  /** Opens the order it became. */
  readonly onOpenOrder: (orderId: string) => void;
  /** Opens Belanja's order form filled with it, to add what is not on the parts list yet. */
  readonly onOpenForm: (order: OrderDraft) => void;
}

export function OrderDraftCard({
  draft,
  onOpenOrder,
  onOpenForm,
}: OrderDraftCardProps): React.JSX.Element | null {
  const start = useDraftedOrder(draft);
  const card = useOrderDraftCard(draft, start.orderId);
  switch (card.kind) {
    case 'reading':
      return null;
    case 'open':
      return <OpenOrder draft={draft} start={start} onOpenForm={onOpenForm} />;
    case 'saved':
      return <SavedOrder draft={draft} order={card.order} onOpenOrder={onOpenOrder} />;
    case 'closed': {
      const { earlier, said, tone } = card;
      return (
        <DraftCard
          title={tp('purchasing.aiDraft.closedTitle')}
          {...draftedText(draft)}
          place={draft.store?.name}
          warning={tone === 'warning' && earlier === null ? said : null}
          outcome={
            earlier !== null
              ? {
                  said,
                  tone: 'attention',
                  open: {
                    label: tp('purchasing.aiDraft.open'),
                    onPress: () => onOpenOrder(earlier.id),
                  },
                }
              : tone === 'muted'
                ? { said, tone }
                : undefined
          }
          testId={TEST_ID}
        />
      );
    }
  }
}

function SavedOrder({
  draft,
  order,
  onOpenOrder,
}: {
  readonly draft: OrderDraftInput;
  readonly order: OrderDetailRow;
  readonly onOpenOrder: (orderId: string) => void;
}): React.JSX.Element {
  const { outcome, hint, send } = useSavedOrder(order, sendToSupplier);
  return (
    <DraftCard
      title={tp('purchasing.aiDraft.savedTitle', { number: order.orderNumber })}
      headline={order.supplierName}
      lines={order.lines.map(draftLineText)}
      place={draft.store?.name}
      warning={leftOut(draft, order)}
      outcome={{
        ...outcome,
        open: { label: tp('purchasing.aiDraft.open'), onPress: () => onOpenOrder(order.id) },
      }}
      hint={send === undefined ? null : hint}
      primary={send === undefined ? undefined : { ...send, icon: Send }}
      testId={TEST_ID}
    />
  );
}

function OpenOrder({
  draft,
  start,
  onOpenForm,
}: {
  readonly draft: OrderDraftInput;
  readonly start: OrderDraft;
  readonly onOpenForm: (order: OrderDraft) => void;
}): React.JSX.Element {
  const form = useOrderDraftForm(draft, start);
  const { order, setOrder } = form;
  const finish = {
    label: tp('purchasing.aiDraft.finish'),
    onPress: () => onOpenForm(order),
    testId: `${TEST_ID}.finish`,
  };
  return (
    <DraftCard
      title={tp('purchasing.aiDraft.title')}
      headline={form.editing ? null : form.supplierName}
      lines={form.editing ? [] : form.lines}
      place={draft.store?.name}
      warning={form.warning}
      errorCode={form.runner.errorCode}
      onClearError={form.runner.clearError}
      hint={form.hint}
      primary={
        form.empty
          ? finish
          : {
              label: tp('purchasing.action.place'),
              onPress: form.place,
              disabled: !form.ready,
              busy: form.busy,
            }
      }
      secondary={[
        ...(form.turn === null || form.empty
          ? []
          : [
              {
                label: form.turn.label,
                onPress: form.turn.press,
                testId: `${TEST_ID}.edit`,
              },
            ]),
        ...(form.warning === null || form.empty ? [] : [finish]),
      ]}
      testId={TEST_ID}
    >
      {form.faulty.map(({ id, note }) => (
        <FaultyNote key={id} note={note} testId={`${TEST_ID}.faulty.${id}`} />
      ))}
      {form.editing && !form.empty ? (
        <div className="flex flex-col gap-3">
          <PickList
            options={supplierOptions(form.suppliers)}
            value={order.supplierId}
            onChange={(supplierId) => setOrder({ ...order, supplierId })}
            label={tp('purchasing.form.supplier')}
            searchHint={tp('purchasing.supplier.searchHint')}
            testId={`${TEST_ID}.supplier`}
          />
          {order.lines.map((line) => (
            <div key={line.itemId} className="flex items-end gap-2">
              <div className="min-w-0 flex-1">
                <QtyField
                  label={line.name}
                  value={line.qty}
                  onChange={(qty) => setOrder(setQty(order, line.itemId, qty))}
                  min={1}
                  max={MAX_LINE_QTY}
                  testId={`${TEST_ID}.line.${line.itemId}.qty`}
                />
              </div>
              <IconButton
                icon={Trash2}
                label={`${tp('purchasing.form.remove')} ${line.name}`}
                onClick={() => setOrder(removeLine(order, line.itemId))}
                data-testid={`${TEST_ID}.line.${line.itemId}.remove`}
              />
            </div>
          ))}
        </div>
      ) : null}
    </DraftCard>
  );
}
