/**
 * A line of several payments opened from Cek catatan bank on a phone: a card settlement, with the
 * slip's total beside Bolusi's and the slip itself, or a day's own QRIS. Below it every payment it
 * stands for, where the one that never came in is flagged. With no settlement yet, only the payments
 * waiting for one.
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

import { tm } from '../i18n.js';
import {
  CHECK_ANSWER_KEY,
  setLine,
  setMissing,
  setPaymentLine,
  setWords,
  useSetPayments,
  type CheckAnswers,
  type CheckSet,
  type SetPayments,
} from '../payment-checks.js';
import type { MoneyEntryRow } from '../queries.js';

import { Line, ReceiptThumb } from './KasSteps.js';

export function SetPaymentsStep({
  chrome,
  set,
  today,
  answers,
  onMatched,
  onBack,
  testID = 'money.checks.card',
}: {
  readonly chrome: ScreenChrome;
  readonly set: CheckSet;
  /** The day's start. */
  readonly today: number;
  readonly answers: CheckAnswers;
  /** "Cocok" for a day's QRIS, once its payments were looked at. */
  readonly onMatched: (set: CheckSet) => void;
  readonly onBack: () => void;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  const [nonce, setNonce] = useState(0);
  const [zoomed, setZoomed] = useState(false);
  const payments = useSetPayments(set, nonce, today);
  const line = setLine(set);
  const words = setWords(set);
  const { card, day } = set;
  const receipt = set.entry?.receipt ?? null;
  const missing = setMissing(set, payments);
  return (
    <FlowScreen
      chrome={chrome}
      title={line.title}
      dirty={false}
      onBack={onBack}
      {...(day?.outcome === null && day.entryIds.length > 0
        ? {
            primaryLabel: tm('money.checks.matched'),
            onPrimary: () => onMatched(set),
            primaryDisabled: answers.answering !== null,
          }
        : {})}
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
      <Text style={styles.facts}>{line.facts[0]}</Text>
      {line.takenBy === null || line.takenBy === '' ? null : (
        <Text style={styles.detail}>{line.takenBy}</Text>
      )}
      <View style={styles.sums}>
        {set.entry === null ? null : (
          <Line
            label={tm('money.card.total')}
            value={formatMoney(set.entry.amount)}
            testID={`${testID}.slipTotal`}
          />
        )}
        <Line
          label={tm('money.checks.card.inBolusi')}
          value={formatMoney(day === null ? card.totals.expected : day.total)}
          testID={`${testID}.bookTotal`}
        />
        {day === null || day.arrives === null ? null : (
          <>
            <Line
              label={tm('money.checks.qris.fee')}
              value={formatMoney(day.arrives - day.total)}
              testID={`${testID}.fee`}
            />
            <Line
              label={tm('money.checks.qris.net')}
              value={formatMoney(day.arrives)}
              strong
              testID={`${testID}.net`}
            />
          </>
        )}
        {missing === null ? null : (
          <Line
            label={tm('money.checks.missingTitle')}
            value={formatMoney(missing)}
            testID={`${testID}.absent`}
          />
        )}
        {line.gap === null ? null : (
          <Line
            label={tm('money.count.difference')}
            value={formatMoney(card?.difference ?? 0)}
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
            <Text style={[styles.detail, styles.none]}>{words.none}</Text>
          ) : (
            <Section
              title={tm('money.checks.col.payment')}
              count={data.rows.length}
              testID={`${testID}.payments`}
            >
              <Text style={styles.ask}>{words.ask}</Text>
              <Rows>
                {data.rows.map((entry) => (
                  <PaymentRow
                    key={entry.id}
                    entry={entry}
                    payments={data}
                    words={words}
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
  words,
  answers: { answering, answer },
  testID,
}: {
  readonly entry: MoneyEntryRow;
  readonly payments: SetPayments;
  readonly words: ReturnType<typeof setWords>;
  readonly answers: CheckAnswers;
  readonly testID: string;
}): React.JSX.Element {
  const line = setPaymentLine(entry, payments);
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
              onPress={() => answer(entry, outcome, line.title, words.on)}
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
          <Chip icon="rejected" tone="danger" label={words.missing} />
          <Text style={styles.detail}>{line.checkedBy}</Text>
        </View>
      ) : null}
    </View>
  );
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
