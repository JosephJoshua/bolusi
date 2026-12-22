/** Goods for another store Tanya AI filled in, checked and sent inside the chat (phone). */
import { color, QuantityStepper, Rows, space, Text, TextButton, type } from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import { DraftCard } from '../../../screen-kit/screens/draft-card.js';
import { MAX_MOVEMENT_QTY } from '../../constants.js';
import { ti } from '../../i18n.js';
import { overStockHint } from '../../take-part.js';
import {
  draftedTransferText,
  notSent,
  sentFrom,
  useSentTransfer,
  useTransferCard,
  useTransferDraftForm,
  type DraftedTransfer,
} from '../../transfers/ai-transfer.js';
import { removeSendLine, setSendQty, type SendDraft } from '../../transfers/form.js';
import type { TransferDetailRow } from '../../transfers/queries.js';
import type { StockRequestDetailRow } from '../../transfers/requests.js';

const TEST_ID = 'inventory.aiTransfer';

export interface TransferDraftCardProps {
  readonly draft: DraftedTransfer;
  /** Opens the transfer it became. */
  readonly onOpenTransfer: (transferId: string) => void;
}

export function TransferDraftCard({
  draft,
  onOpenTransfer,
}: TransferDraftCardProps): React.JSX.Element | null {
  const card = useTransferCard(draft);
  switch (card.kind) {
    case 'reading':
      return null;
    case 'open':
      return <OpenTransfer draft={draft} start={card.start} requests={card.requests} />;
    case 'sent':
      return <SentTransfer draft={draft} transfer={card.transfer} onOpen={onOpenTransfer} />;
    case 'closed': {
      const { earlier, said, tone } = card;
      return (
        <DraftCard
          title={ti('inventory.transfer.ai.closedTitle')}
          {...draftedTransferText(draft)}
          place={sentFrom(draft)}
          warning={tone === 'warning' ? said : null}
          outcome={tone === 'muted' ? { said, tone } : undefined}
          primary={
            earlier === null
              ? undefined
              : {
                  label: ti('inventory.transfer.ai.open'),
                  onPress: () => onOpenTransfer(earlier.id),
                }
          }
          testID={TEST_ID}
        />
      );
    }
  }
}

function SentTransfer({
  draft,
  transfer,
  onOpen,
}: {
  readonly draft: DraftedTransfer;
  readonly transfer: TransferDetailRow;
  readonly onOpen: (transferId: string) => void;
}): React.JSX.Element {
  const { headline, lines, outcome } = useSentTransfer(draft, transfer);
  return (
    <DraftCard
      title={ti('inventory.transfer.ai.savedTitle', { number: transfer.transferNumber })}
      headline={headline}
      lines={lines}
      place={sentFrom(draft)}
      warning={notSent(draft)}
      outcome={{
        ...outcome,
        open: { label: ti('inventory.transfer.ai.open'), onPress: () => onOpen(transfer.id) },
      }}
      testID={TEST_ID}
    />
  );
}

function OpenTransfer({
  draft,
  start,
  requests,
}: {
  readonly draft: DraftedTransfer;
  readonly start: SendDraft;
  readonly requests: readonly StockRequestDetailRow[];
}): React.JSX.Element {
  const form = useTransferDraftForm(draft, start, requests);
  return (
    <DraftCard
      title={ti('inventory.transfer.ai.title')}
      headline={form.headline}
      lines={[
        ...(form.answers === null ? [] : [form.answers]),
        ...(form.editing ? [] : form.lines),
      ]}
      place={sentFrom(draft)}
      warning={form.warning}
      errorCode={form.runner.errorCode}
      onClearError={form.runner.clearError}
      hint={form.hint}
      primary={{
        label: ti('inventory.transfer.ai.send'),
        onPress: form.send,
        disabled: !form.ready,
        busy: form.busy,
      }}
      secondary={[{ label: form.turn.label, onPress: form.turn.press, testID: `${TEST_ID}.edit` }]}
      testID={TEST_ID}
    >
      {form.editing ? (
        <Rows>
          {form.draft.lines.map((line) => {
            const over = overStockHint(line, line.qty);
            return (
              <View key={line.itemId} style={styles.line}>
                <Text style={styles.name}>{line.name}</Text>
                {over === null ? null : <Text style={styles.over}>{over}</Text>}
                <View style={styles.qty}>
                  {form.draft.lines.length === 1 ? (
                    <View />
                  ) : (
                    <TextButton
                      label={ti('inventory.transfer.form.remove')}
                      accessibilityLabel={`${ti('inventory.transfer.form.remove')} ${line.name}`}
                      tone="danger"
                      onPress={() => form.setDraft(removeSendLine(form.draft, line.itemId))}
                      edge="start"
                      testID={`${TEST_ID}.line.${line.itemId}.remove`}
                    />
                  )}
                  <QuantityStepper
                    label={`${ti('inventory.transfer.form.qty')} ${line.name}`}
                    labelShown={false}
                    value={line.qty}
                    onChange={(qty) => form.setDraft(setSendQty(form.draft, line.itemId, qty))}
                    min={1}
                    max={MAX_MOVEMENT_QTY}
                    decreaseLabel={ti('inventory.stepper.decrease')}
                    increaseLabel={ti('inventory.stepper.increase')}
                    testID={`${TEST_ID}.line.${line.itemId}.qty`}
                  />
                </View>
              </View>
            );
          })}
        </Rows>
      ) : null}
    </DraftCard>
  );
}

const styles = StyleSheet.create({
  line: { paddingVertical: space.md, gap: space.xs },
  name: { ...type.bodyBold, color: color.text },
  qty: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.md,
  },
  over: { ...type.bodySm, color: color.warning },
});
