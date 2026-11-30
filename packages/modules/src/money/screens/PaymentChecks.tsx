/**
 * Cocokkan mutasi on a phone: an owner goes down the transfer, QRIS and EDC payments the counter
 * took by hand, beside the bank statement, and answers each one: "Cocok", or "Tidak ada di mutasi",
 * which keeps it on the list, in its own group at the top with who flagged it, until it turns up
 * or is cancelled. Each answer can be taken back from its toast, and those found today stay at the
 * foot of the list, so a slip seen later can still be put right.
 */
import { Amount, Button, EmptyState, Icon, Rows, color, space, type, Text } from '@bolusi/ui';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  FlowScreen,
  QueryView,
  Section,
  type ScreenChrome,
} from '../../screen-kit/screens/views.js';

import { tm } from '../i18n.js';
import { dayStart } from '../kas.js';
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
  /** The clock, for which finds are today's. */
  readonly now: () => number;
  readonly onBack: () => void;
  readonly testID?: string | undefined;
}

export function PaymentChecksStep({
  chrome,
  now,
  onBack,
  testID = 'money.checks',
}: PaymentChecksStepProps): React.JSX.Element {
  const [pages, setPages] = useState(1);
  const [nonce, setNonce] = useState(0);
  const checks = usePaymentChecks(pages, nonce, dayStart(now()));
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
        {({ rows, matched, more, customers, accounts }) => {
          if (rows.length === 0 && matched.length === 0) {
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
              {rows.length === 0 ? (
                <EmptyState title={tm('money.checks.none')} testID={`${testID}.empty`} />
              ) : null}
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
              {matched.length === 0 ? null : (
                <Section
                  title={tm('money.checks.matchedTitle')}
                  count={matched.length}
                  testID={`${testID}.matched`}
                >
                  {group(matched)}
                </Section>
              )}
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
      {/* By what, when and its reference on one line, wrapping between whole facts. */}
      <Text style={styles.fact}>{line.facts.join(' ·\u00a0')}</Text>
      {line.takenBy === null ? null : <Text style={styles.detail}>{line.takenBy}</Text>}
      {/* "Cocok" first on every open row, so it sits in one column down the list. Both answers are
          sized to their words: at 360 dp half a row is too narrow for "Tidak ada di mutasi" on one
          line. An answered payment has one way on, with who answered it and when beside it, where
          the second answer stands on the open rows. */}
      <View style={styles.answers}>
        {/* A payment found today leads with who found it, so its "Tidak ada di mutasi" stands
            apart from the "Cocok" every row above has in that place. */}
        {line.state === 'matched' ? null : line.answers.map(answerButton)}
        {line.checkedBy === null ? null : (
          <View style={styles.checked} testID={`${testID}.checked`}>
            <Icon
              name={line.state === 'missing' ? 'rejected' : 'success'}
              size={16}
              color={line.state === 'missing' ? color.danger : color.success}
            />
            <Text style={styles.detail}>{line.checkedBy}</Text>
          </View>
        )}
        {line.state === 'matched' ? line.answers.map(answerButton) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  item: { paddingVertical: space.md },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  title: { ...type.bodyBold, color: color.text, flex: 1 },
  // What the owner looks for on the statement reads at full strength; who took it is quieter.
  fact: { ...type.bodySm, color: color.text, marginTop: space.xs },
  detail: { ...type.caption, color: color.textMuted, marginTop: space.xs, flexShrink: 1 },
  // Beside the answer while there is room for a name, else on its own line under it.
  checked: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 160,
    minWidth: 0,
  },
  answers: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: space.sm,
    marginTop: space.md,
  },
  more: { marginTop: space.lg },
});
