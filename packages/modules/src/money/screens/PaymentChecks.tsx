/**
 * Cocokkan mutasi on a phone: an owner goes down the transfer, QRIS and EDC payments the counter
 * took by hand, beside the bank statement, and answers each one: "Cocok", or "Tidak ada di mutasi",
 * which keeps it on the list, in its own group at the top with who flagged it, until it turns up
 * or is cancelled. Each answer can be taken back from its toast.
 */
import {
  Amount,
  Button,
  EmptyState,
  Icon,
  InlineAction,
  Rows,
  color,
  space,
  type,
  Text,
} from '@bolusi/ui';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  FlowScreen,
  QueryView,
  Section,
  type ScreenChrome,
} from '../../screen-kit/screens/views.js';

import { tm } from '../i18n.js';
import {
  CHECK_ANSWER_KEY,
  checkLine,
  useCheckAnswers,
  usePaymentChecks,
  type CheckAnswers,
} from '../payment-checks.js';
import type { PaymentCheckOutcome } from '../constants.js';
import type { MoneyEntryRow, PaymentAccountRow } from '../queries.js';

export interface PaymentChecksStepProps {
  readonly chrome: ScreenChrome;
  readonly onBack: () => void;
  readonly testID?: string | undefined;
}

export function PaymentChecksStep({
  chrome,
  onBack,
  testID = 'money.checks',
}: PaymentChecksStepProps): React.JSX.Element {
  const [pages, setPages] = useState(1);
  const [nonce, setNonce] = useState(0);
  const checks = usePaymentChecks(pages, nonce);
  // The payment being answered: its buttons wait, the others stay usable.
  const answers = useCheckAnswers();

  return (
    <FlowScreen
      chrome={chrome}
      title={tm('money.checks.title')}
      onBack={onBack}
      busy={false}
      notice={answers.note}
      onClearNotice={answers.clearNote}
      errorCode={answers.errorCode}
      onClearError={answers.clearError}
      testID={testID}
    >
      <QueryView
        query={checks}
        onBack={onBack}
        onRetry={() => setNonce((n) => n + 1)}
        testID={testID}
      >
        {({ rows, more, customers, accounts }) => {
          if (rows.length === 0) {
            return <EmptyState title={tm('money.checks.none')} testID={`${testID}.empty`} />;
          }
          // Flagged ones first, apart: they wait on a different question (has it turned up yet?).
          const missing = rows.filter((row) => row.checkedOutcome === 'missing');
          const open = rows.filter((row) => row.checkedOutcome !== 'missing');
          const group = (list: readonly MoneyEntryRow[]) => (
            <Rows>
              {list.map((entry) => (
                <CheckRow
                  key={entry.id}
                  entry={entry}
                  accounts={accounts}
                  customer={
                    entry.documentId === null ? null : (customers.get(entry.documentId) ?? null)
                  }
                  answers={answers}
                  testID={`${testID}.entry.${entry.id}`}
                />
              ))}
            </Rows>
          );
          return (
            <View>
              {missing.length === 0 ? null : (
                <Section
                  first
                  title={tm('money.checks.missingTitle')}
                  count={missing.length}
                  testID={`${testID}.missing`}
                >
                  {group(missing)}
                </Section>
              )}
              {open.length === 0 ? null : (
                <Section
                  first={missing.length === 0}
                  title={tm('money.checks.openTitle')}
                  count={open.length}
                  testID={`${testID}.open`}
                >
                  {group(open)}
                </Section>
              )}
              {more ? (
                <View style={styles.more}>
                  <Button
                    label={tm('money.history.more')}
                    variant="secondary"
                    onPress={() => setPages((n) => n + 1)}
                    testID={`${testID}.more`}
                  />
                </View>
              ) : null}
            </View>
          );
        }}
      </QueryView>
    </FlowScreen>
  );
}

function CheckRow({
  entry,
  accounts,
  customer,
  answers: { answering, answer },
  testID,
}: {
  readonly entry: MoneyEntryRow;
  readonly accounts: readonly PaymentAccountRow[];
  readonly customer: string | null;
  readonly answers: CheckAnswers;
  readonly testID: string;
}): React.JSX.Element {
  const line = checkLine(entry, accounts, customer);
  const answerButton = (outcome: PaymentCheckOutcome) => (
    <Button
      key={outcome}
      label={tm(CHECK_ANSWER_KEY[outcome])}
      // Every row has its answers: none is filled, so nothing outranks the rest.
      variant="secondary"
      size="compact"
      busy={answering === entry.id}
      disabled={answering !== null && answering !== entry.id}
      onPress={() => answer(entry, outcome, line.title)}
      testID={`${testID}.${outcome}`}
    />
  );
  return (
    <View style={styles.item} testID={testID}>
      <View style={styles.head}>
        <Text style={styles.title}>{line.title}</Text>
        <Amount value={entry.amount} size="strong" testID={`${testID}.amount`} />
      </View>
      {[...line.lines, line.takenBy].map((text) =>
        text === null ? null : (
          <Text key={text} style={styles.detail}>
            {text}
          </Text>
        ),
      )}
      {line.missing ? (
        // A flagged one has one way on, once it turns up: who flagged it, with "Cocok" beside.
        <View style={styles.flagRow}>
          <InlineAction action={answerButton('matched')} testID={`${testID}.flagRow`}>
            <View style={styles.flag} testID={`${testID}.flag`}>
              <Icon name="rejected" size={16} color={color.danger} />
              <Text style={styles.flagText}>{line.flaggedBy ?? tm('money.checks.missing')}</Text>
            </View>
          </InlineAction>
        </View>
      ) : (
        // "Cocok" first and the same width on every row, so it sits in one column down the list.
        // Both sized to their words: at 360 dp half a row is too narrow for "Tidak ada di mutasi"
        // on one line, and at a large font the longer answer wraps under "Cocok".
        <View style={styles.answers}>{line.answers.map(answerButton)}</View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  item: { paddingVertical: space.md },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  title: { ...type.bodyBold, color: color.text, flex: 1 },
  detail: { ...type.caption, color: color.textMuted, marginTop: space.xs },
  flagRow: { marginTop: space.sm },
  flag: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  flagText: { ...type.bodySm, fontWeight: '600', color: color.danger, flexShrink: 1 },
  answers: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginTop: space.md },
  more: { marginTop: space.lg },
});
