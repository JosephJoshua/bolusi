/**
 * One card settlement opened from Cocokkan mutasi on a phone: the slip's total beside Bolusi's, the
 * slip itself, and every payment it covers, where the one that never reached the machine is flagged.
 * With no settlement yet, only the payments waiting for one.
 */
import { formatMoney, t } from '@bolusi/i18n';
import {
  Amount,
  Button,
  Chip,
  InlineAction,
  PhotoViewer,
  Rows,
  Text,
  color,
  space,
  type,
} from '@bolusi/ui';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import {
  FlowScreen,
  QueryView,
  Section,
  type ScreenChrome,
} from '../../screen-kit/screens/views.js';

import type { CardSettlementRow } from '../card-settlements.js';
import { tm } from '../i18n.js';
import {
  CHECK_ANSWER_KEY,
  cardKey,
  cardLine,
  cardPaymentLine,
  useCardPayments,
  type CardPayments,
  type CheckAnswers,
} from '../payment-checks.js';
import type { MoneyEntryRow } from '../queries.js';

import { Line, ReceiptThumb } from './KasSteps.js';

export function CardPaymentsStep({
  chrome,
  card,
  answers,
  onBack,
  testID = 'money.checks.card',
}: {
  readonly chrome: ScreenChrome;
  readonly card: CardSettlementRow;
  readonly answers: CheckAnswers;
  readonly onBack: () => void;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  const [nonce, setNonce] = useState(0);
  const [zoomed, setZoomed] = useState(false);
  const payments = useCardPayments(card, nonce);
  const line = cardLine(card);
  const receipt = card.entry?.receipt ?? null;
  return (
    <FlowScreen
      chrome={chrome}
      title={card.name}
      dirty={false}
      onBack={onBack}
      busy={false}
      notice={answers.note}
      onClearNotice={answers.clearNote}
      errorCode={answers.errorCode}
      onClearError={answers.clearError}
      overlay={
        zoomed && receipt !== null ? (
          <PhotoViewer
            photos={[{ key: receipt.mediaId, label: tm('money.card.slip') }]}
            initialIndex={0}
            renderImage={() => (
              <ReceiptThumb receipt={receipt} full testID={`${testID}.slipFull`} />
            )}
            onClose={() => setZoomed(false)}
            labels={{
              close: t('core.action.close'),
              share: t('core.action.close'),
              // One photo: the line under its title says which slip it is.
              position: () => line.facts.join(' '),
              shareFailed: '',
            }}
            testID={`${testID}.slipViewer`}
          />
        ) : null
      }
      testID={testID}
    >
      <Text style={styles.facts}>{line.facts.join(' ')}</Text>
      {line.takenBy === null || line.takenBy === '' ? null : (
        <Text style={styles.detail}>{line.takenBy}</Text>
      )}
      <View style={styles.sums}>
        {card.entry === null ? null : (
          <Line
            label={tm('money.card.total')}
            value={formatMoney(card.entry.amount)}
            testID={`${testID}.slipTotal`}
          />
        )}
        <Line
          label={tm('money.checks.card.inBolusi')}
          value={formatMoney(card.totals.expected)}
          testID={`${testID}.bookTotal`}
        />
        {line.gap === null ? null : (
          <Line
            label={tm('money.count.difference')}
            value={formatMoney(card.difference ?? 0)}
            strong
            tone={line.gap.tone}
            testID={`${testID}.gap`}
          />
        )}
      </View>
      {receipt === null ? null : (
        <Pressable
          accessibilityRole="imagebutton"
          accessibilityLabel={tm('money.card.slip')}
          onPress={() => setZoomed(true)}
          style={styles.slip}
          testID={`${testID}.slipOpen`}
        >
          <ReceiptThumb receipt={receipt} full testID={`${testID}.slipPhoto`} />
        </Pressable>
      )}
      <QueryView
        query={payments}
        onBack={onBack}
        onRetry={() => setNonce((n) => n + 1)}
        testID={testID}
      >
        {(data) =>
          data.rows.length === 0 ? (
            <Text style={[styles.detail, styles.none]}>{tm('money.checks.card.none')}</Text>
          ) : (
            <Section
              title={tm('money.checks.col.payment')}
              count={data.rows.length}
              testID={`${testID}.payments`}
            >
              <Text style={styles.ask}>{tm('money.checks.card.ask')}</Text>
              <Rows>
                {data.rows.map((entry) => (
                  <PaymentRow
                    key={entry.id}
                    entry={entry}
                    payments={data}
                    answers={answers}
                    testID={`${testID}.entry.${entry.id}`}
                  />
                ))}
              </Rows>
            </Section>
          )
        }
      </QueryView>
    </FlowScreen>
  );
}

function PaymentRow({
  entry,
  payments,
  answers: { answering, answer },
  testID,
}: {
  readonly entry: MoneyEntryRow;
  readonly payments: CardPayments;
  readonly answers: CheckAnswers;
  readonly testID: string;
}): React.JSX.Element {
  const line = cardPaymentLine(entry, payments);
  return (
    <View style={styles.item} testID={testID}>
      <View style={styles.head}>
        <Text style={styles.title}>{line.title}</Text>
        <Amount value={line.amount} size="strong" testID={`${testID}.amount`} />
      </View>
      <View style={styles.foot}>
        <InlineAction
          action={line.answers.map((outcome) => (
            <Button
              key={outcome}
              label={tm(CHECK_ANSWER_KEY[outcome])}
              variant="secondary"
              size="compact"
              busy={answering === entry.id}
              disabled={answering !== null && answering !== entry.id}
              onPress={() => answer(entry, outcome, line.title, 'slip')}
              testID={`${testID}.${outcome}`}
            />
          ))}
        >
          <Text style={styles.facts}>{line.facts.join(' ')}</Text>
        </InlineAction>
      </View>
      {line.takenBy === null ? null : <Text style={styles.detail}>{line.takenBy}</Text>}
      {line.state === 'missing' ? (
        <View style={styles.missing} testID={`${testID}.missing`}>
          <Chip icon="rejected" tone="danger" label={tm('money.checks.card.missing')} />
          <Text style={styles.detail}>{line.checkedBy}</Text>
        </View>
      ) : null}
    </View>
  );
}

/** The card as the list has it now, or as it was opened once it has left the list. */
export function liveCard(
  cards: readonly CardSettlementRow[],
  opened: CardSettlementRow,
): CardSettlementRow {
  return cards.find((card) => cardKey(card) === cardKey(opened)) ?? opened;
}

const styles = StyleSheet.create({
  facts: { ...type.bodySm, color: color.text },
  detail: { ...type.caption, color: color.textMuted, marginTop: space.xs },
  none: { marginTop: space.lg },
  sums: { marginTop: space.lg, gap: space.sm },
  slip: { height: 280, marginTop: space.lg },
  item: { paddingVertical: space.md },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  title: { ...type.bodyBold, color: color.text, flex: 1 },
  foot: { marginTop: space.xs },
  ask: { ...type.bodySm, color: color.textMuted },
  missing: { alignItems: 'flex-start', marginTop: space.sm },
});
