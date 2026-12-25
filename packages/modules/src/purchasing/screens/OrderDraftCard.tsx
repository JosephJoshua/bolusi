/** A supplier order Tanya AI filled in, checked and placed inside the chat (phone). */
import { color, QuantityStepper, Rows, space, Text, TextButton, type } from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import { limitText } from '../../screen-kit/index.js';
import { DraftCard } from '../../screen-kit/screens/draft-card.js';
import { PickField } from '../../screen-kit/screens/pick.js';
import { MAX_LINE_QTY } from '../constants.js';
import { tp } from '../i18n.js';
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
import {
  lineQtyLabel,
  removeLine,
  setQty,
  supplierOptions,
  type OrderDraft,
} from '../order-form.js';

import type { OrderDetailRow } from '../queries.js';
import { FaultyNote } from './FaultyNote.js';
import { sendToSupplier } from './send-message.js';

const TEST_ID = 'purchasing.draft';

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
          warning={tone === 'warning' ? said : null}
          outcome={tone === 'muted' ? { said, tone } : undefined}
          primary={
            earlier === null
              ? undefined
              : { label: tp('purchasing.aiDraft.open'), onPress: () => onOpenOrder(earlier.id) }
          }
          testID={TEST_ID}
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
      primary={send}
      testID={TEST_ID}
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
    testID: `${TEST_ID}.finish`,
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
                testID: `${TEST_ID}.edit`,
              },
            ]),
        ...(form.warning === null || form.empty ? [] : [finish]),
      ]}
      testID={TEST_ID}
    >
      {form.faulty.map(({ id, note }) => (
        <FaultyNote key={id} note={note} testID={`${TEST_ID}.faulty.${id}`} />
      ))}
      {form.editing && !form.empty ? (
        <View style={styles.fields}>
          <View style={styles.field}>
            <Text style={styles.fieldLabel}>{tp('purchasing.form.supplier')}</Text>
            {/* A list too long for the card is picked on Belanja's own form. */}
            <PickField
              options={supplierOptions(form.suppliers)}
              value={order.supplierId}
              onChange={(supplierId) => setOrder({ ...order, supplierId })}
              onOpen={() => onOpenForm(order)}
              placeholder={tp('purchasing.supplier.pick')}
              testID={`${TEST_ID}.supplier`}
            />
          </View>
          <Rows>
            {order.lines.map((line) => (
              <View key={line.itemId} style={styles.line}>
                <Text style={styles.lineName}>{line.name}</Text>
                <View style={styles.lineQty}>
                  <QuantityStepper
                    label={lineQtyLabel(line)}
                    value={line.qty}
                    onChange={(qty) => setOrder(setQty(order, line.itemId, qty))}
                    min={1}
                    max={MAX_LINE_QTY}
                    decreaseLabel={tp('purchasing.form.decrease')}
                    increaseLabel={tp('purchasing.form.increase')}
                    limitLabel={limitText}
                    testID={`${TEST_ID}.line.${line.itemId}.qty`}
                  />
                  <TextButton
                    label={tp('purchasing.form.remove')}
                    accessibilityLabel={`${tp('purchasing.form.remove')} ${line.name}`}
                    tone="danger"
                    onPress={() => setOrder(removeLine(order, line.itemId))}
                    edge="end"
                    testID={`${TEST_ID}.line.${line.itemId}.remove`}
                  />
                </View>
              </View>
            ))}
          </Rows>
        </View>
      ) : null}
    </DraftCard>
  );
}

const styles = StyleSheet.create({
  fields: { gap: space.md },
  field: { gap: space.xs },
  fieldLabel: { ...type.caption, color: color.textMuted },
  line: { paddingVertical: space.sm, gap: space.sm },
  lineName: { ...type.bodyBold, color: color.text },
  lineQty: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    gap: space.sm,
  },
});
