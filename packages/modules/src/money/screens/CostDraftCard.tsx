/** A store cost Tanya AI filled in, checked and saved inside the chat (phone). */
import { PhotoSlot, SegmentedControl, space, Text, TextInput, type, color } from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import { DraftCard } from '../../screen-kit/screens/draft-card.js';
import { MAX_REASON, OTHER_CATEGORY } from '../constants.js';
import {
  useCostDraftCard,
  useCostDraftForm,
  type CostDraftInput,
  type CostDraftLanded,
} from '../cost-draft.js';
import { tm } from '../i18n.js';

import { AmountField, ReceiptThumb } from './KasSteps.js';

const TEST_ID = 'money.draft';

export interface CostDraftCardProps {
  readonly draft: CostDraftInput;
  /** Opens Kas, where the saved cost is. */
  readonly onOpenKas: () => void;
}

export function CostDraftCard({ draft, onOpenKas }: CostDraftCardProps): React.JSX.Element | null {
  const { entryId, land, card } = useCostDraftCard(draft);
  if (card.kind === 'reading') return null;
  if (card.kind === 'open') {
    return <OpenCost draft={draft} entryId={entryId} note={card.note} onLanded={land} />;
  }
  const openKas = { label: tm('money.aiDraft.open'), onPress: onOpenKas };
  return (
    <DraftCard
      title={card.title}
      headline={card.headline}
      amount
      lines={card.lines}
      place={draft.store?.name}
      warning={card.warning}
      outcome={
        card.outcome === null
          ? undefined
          : { ...card.outcome, open: card.inKas ? openKas : undefined }
      }
      primary={card.outcome === null && card.inKas ? openKas : undefined}
      testID={TEST_ID}
    />
  );
}

function OpenCost({
  draft,
  entryId,
  note,
  onLanded,
}: {
  readonly draft: CostDraftInput;
  readonly entryId: string;
  /** Why it is open again. */
  readonly note: string | null;
  readonly onLanded: (landed: CostDraftLanded) => void;
}): React.JSX.Element {
  const form = useCostDraftForm(draft, entryId, onLanded);
  const { move, editing, primary } = form;
  return (
    <DraftCard
      title={tm('money.aiDraft.title')}
      headline={editing && move.receipt === null ? null : form.headline}
      amount
      lines={editing ? [] : form.lines}
      place={draft.store?.name}
      aside={
        move.receipt === null ? null : (
          <PhotoSlot
            label={tm('money.move.receiptRetake')}
            actionLabel={tm('money.move.receipt')}
            image={<ReceiptThumb receipt={move.receipt} testID={`${TEST_ID}.receiptThumb`} />}
            onPress={move.takeReceipt}
            testID={`${TEST_ID}.receipt`}
          />
        )
      }
      warning={move.amountNote ?? (move.receiptNote?.warning ? move.receiptNote.text : note)}
      errorCode={move.runner.errorCode}
      onClearError={move.runner.clearError}
      hint={form.hint}
      primary={{
        label: primary.label,
        onPress: primary.press,
        disabled: primary.disabled,
        busy: form.busy,
      }}
      secondary={
        form.turn === null
          ? []
          : [{ label: form.turn.label, onPress: form.turn.press, testID: `${TEST_ID}.edit` }]
      }
      testID={TEST_ID}
    >
      {editing ? (
        <View style={styles.fields}>
          <AmountField
            label={tm('money.pay.amount')}
            digits={move.digits}
            onChange={move.setDigits}
            testID={`${TEST_ID}.amount`}
          />
          <TextInput
            label={tm('money.move.reason')}
            value={move.reason}
            onChangeText={move.setReason}
            maxLength={MAX_REASON}
            testID={`${TEST_ID}.reason`}
          />
          <View style={styles.field}>
            <Text style={styles.fieldLabel}>{tm('money.move.category')}</Text>
            <SegmentedControl
              options={move.categories.map((choice) => ({
                value: choice.id ?? OTHER_CATEGORY,
                label: choice.name,
              }))}
              value={move.category === undefined ? '' : (move.category ?? OTHER_CATEGORY)}
              onChange={(value) => move.setCategory(value === OTHER_CATEGORY ? null : value)}
              layout="scroll"
              size="compact"
              testID={`${TEST_ID}.category`}
            />
          </View>
          {move.throughChoices.length === 0 ? null : (
            <View style={styles.field}>
              <Text style={styles.fieldLabel}>{move.throughLabel}</Text>
              <SegmentedControl
                options={move.throughChoices}
                value={move.through}
                onChange={move.setThrough}
                testID={`${TEST_ID}.through`}
              />
            </View>
          )}
        </View>
      ) : null}
    </DraftCard>
  );
}

const styles = StyleSheet.create({
  fields: { gap: space.md },
  field: { gap: space.sm },
  fieldLabel: { ...type.caption, color: color.textMuted },
});
