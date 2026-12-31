/**
 * Cek catatan bank on a phone: an owner goes down the transfer, QRIS and EDC payments the counter
 * took by hand, beside the bank statement, and answers each one: "Cocok", or "Tidak ada" (in mutasi),
 * which keeps it on the list, in its own group at the top with who flagged it, until it turns up
 * or is cancelled. Each answer can be taken back from its toast, and those found today stay at the
 * foot of the list, so a slip seen later can still be put right. Card payments are answered a
 * settlement at a time, and the store's own QRIS a day at a time; each opens to its payments
 * (CardPayments.tsx).
 */
import {
  Amount,
  Button,
  ButtonRow,
  ConfirmSheet,
  EmptyState,
  Icon,
  InlineAction,
  Rows,
  SegmentedControl,
  TextButton,
  TextInput,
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

import { ta } from '../../approvals/i18n.js';
import { tm } from '../i18n.js';
import { dayStart, type DocumentOpener } from '../kas.js';
import {
  CHECK_ANSWER_KEY,
  checkGroups,
  checkLine,
  itemAmount,
  itemLine,
  liveSet,
  setOf,
  settlesAsDeposit,
  takesFile,
  useBankFilter,
  useCardAnswers,
  useCheckAnswers,
  useMaySettleDeposits,
  usePaymentChecks,
  useSettleDeposit,
  useVoidsMissing,
  type CardAnswers,
  type CheckAnswers,
  type CheckItem,
  type CheckLine,
  type CheckSet,
  type DepositSettlement,
} from '../payment-checks.js';
import { MAX_REASON, type PaymentCheckOutcome } from '../constants.js';
import { useDoneNote } from '../../screen-kit/index.js';
import type { MoneyEntryRow, PaymentAccountRow } from '../queries.js';

import { useMoneyRuntime } from '../runtime.js';
import { matchesByFile } from '../statement-check.js';

import { VoidPaymentStep } from './KasHistory.js';
import { SetPaymentsStep } from './CardPayments.js';
import { StatementCheckStep } from './StatementCheck.js';

export interface PaymentChecksStepProps {
  readonly chrome: ScreenChrome;
  /** The clock, for which finds are today's. */
  readonly now: () => number;
  readonly onBack: () => void;
  /** Opens the servisan or sale a payment was for. */
  readonly openDocument?: DocumentOpener | undefined;
  readonly testID?: string | undefined;
}

export function PaymentChecksStep({
  chrome,
  now,
  onBack,
  openDocument,
  testID = 'money.checks',
}: PaymentChecksStepProps): React.JSX.Element {
  const [pages, setPages] = useState(1);
  const [nonce, setNonce] = useState(0);
  const checks = usePaymentChecks(pages, nonce, dayStart(now()));
  // The payment being answered: its buttons wait, the others stay usable.
  const answers = useCheckAnswers();
  const cardAnswers = useCardAnswers(answers);
  // The settlement or QRIS day opened to its payments.
  const [opened, setOpened] = useState<CheckSet | null>(null);
  // A deposit found missing being settled by an owner, with the accounts that name its bank.
  const [settling, setSettling] = useState<{
    readonly entry: MoneyEntryRow;
    readonly accounts: readonly PaymentAccountRow[];
  } | null>(null);
  // A downloaded statement being matched against the list.
  const [reading, setReading] = useState(false);
  const banks = useBankFilter(checks.status === 'ready' ? checks.data : null);
  const settled = useDoneNote();
  const byFile = matchesByFile(useMoneyRuntime().hasPermission);
  const maySettle = useMaySettleDeposits();
  // A payment that never came in, being cancelled.
  const [voiding, setVoiding] = useState<MoneyEntryRow | null>(null);
  const voidsMissing = useVoidsMissing();

  if (reading) {
    return (
      <StatementCheckStep
        chrome={chrome}
        now={now}
        bankId={banks.bankId}
        onBack={() => setReading(false)}
        onDone={(note) => {
          setReading(false);
          settled.say(note);
          setNonce((n) => n + 1);
        }}
        testID={`${testID}.statement`}
      />
    );
  }

  if (settling !== null) {
    return (
      <SettleDepositStep
        chrome={chrome}
        entry={settling.entry}
        accounts={settling.accounts}
        onBack={() => setSettling(null)}
        onDone={(note) => {
          setSettling(null);
          settled.say(note);
          setNonce((n) => n + 1);
        }}
        testID={`${testID}.settle`}
      />
    );
  }

  if (voiding !== null) {
    const leave = (note: string): void => {
      setVoiding(null);
      settled.say(note);
    };
    return (
      <VoidPaymentStep
        chrome={chrome}
        entry={voiding}
        cancelling
        onDone={() => leave(tm('money.checks.voided'))}
        onAsked={() => leave(ta('approvals.done.asked'))}
        onCancel={() => setVoiding(null)}
        openDocument={openDocument}
        testID={`${testID}.void`}
      />
    );
  }

  if (opened !== null) {
    return (
      <SetPaymentsStep
        chrome={chrome}
        set={checks.status === 'ready' ? liveSet(checks.data, opened) : opened}
        today={dayStart(now())}
        answers={answers}
        onMatched={(set) => {
          cardAnswers.answer(set, 'matched', '');
          setOpened(null);
        }}
        onBack={() => setOpened(null)}
        testID={`${testID}.${opened.day === null ? 'card' : 'set'}`}
      />
    );
  }

  return (
    <FlowScreen
      chrome={chrome}
      title={tm('money.checks.title')}
      dirty={false}
      onBack={onBack}
      busy={false}
      overlay={
        cardAnswers.confirm === null ? null : (
          <ConfirmSheet
            title={cardAnswers.confirm.title}
            message={cardAnswers.confirm.message}
            confirmLabel={tm('money.checks.card.confirm')}
            tone="primary"
            onConfirm={cardAnswers.confirmed}
            cancelLabel={tm('money.checks.card.keep')}
            onCancel={cardAnswers.cancel}
            testID={`${testID}.confirmGap`}
          />
        )
      }
      notice={settled.note ?? answers.note}
      onClearNotice={() => {
        settled.say(null);
        answers.clearNote();
      }}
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
        {(data) => {
          const groups = checkGroups(data);
          const missing = groups.missing.filter(banks.shows);
          const open = groups.open.filter(banks.shows);
          const unsettled = groups.unsettled.filter(banks.shows);
          const matched = groups.matched.filter(banks.shows);
          const waiting = missing.length + open.length + unsettled.length;
          // The list by hand is for what the file leaves over; the file also checks the balance.
          const file =
            !byFile || !takesFile(data) ? null : (
              <View style={styles.file}>
                <Button
                  label={tm('money.statement.action')}
                  variant="secondary"
                  size="compact"
                  onPress={() => setReading(true)}
                  testID={`${testID}.file`}
                />
              </View>
            );
          const bank =
            banks.options === null ? null : (
              <View style={styles.banks}>
                <SegmentedControl
                  options={banks.options}
                  value={banks.value}
                  onChange={banks.set}
                  layout="scroll"
                  size="compact"
                  testID={`${testID}.bank`}
                />
              </View>
            );
          if (waiting === 0 && matched.length === 0) {
            return (
              <View>
                {bank}
                {file}
                <EmptyState title={tm('money.checks.none')} testID={`${testID}.empty`} />
              </View>
            );
          }
          const group = (list: readonly CheckItem[]) => (
            <Rows>
              {list.map((item) => {
                const { entry } = item;
                const set = setOf(item);
                return (
                  <CheckRow
                    key={item.id}
                    item={item}
                    line={itemLine(item, data)}
                    answers={{ answering: answers.answering, answer: cardAnswers.answer }}
                    onView={set === null ? undefined : () => setOpened(set)}
                    onSettle={
                      maySettle && entry !== null && settlesAsDeposit(entry)
                        ? () => setSettling({ entry, accounts: data.accounts })
                        : undefined
                    }
                    onVoid={
                      entry !== null && item.card === null && voidsMissing(entry)
                        ? () => setVoiding(entry)
                        : undefined
                    }
                    testID={`${testID}.entry.${item.id}`}
                  />
                );
              })}
            </Rows>
          );
          return (
            <View>
              {bank}
              {file}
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
              {unsettled.length === 0 ? null : (
                <Section
                  first={missing.length + open.length === 0}
                  title={tm('money.checks.card.open')}
                  count={unsettled.length}
                  testID={`${testID}.unsettled`}
                >
                  {group(unsettled)}
                </Section>
              )}
              {waiting === 0 ? (
                <EmptyState title={tm('money.checks.none')} testID={`${testID}.empty`} />
              ) : null}
              {data.more ? (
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
  item,
  line,
  answers: { answering, answer },
  onView,
  onSettle,
  onVoid,
  testID,
}: {
  readonly item: CheckItem;
  readonly line: CheckLine;
  readonly answers: Pick<CheckAnswers, 'answering'> & Pick<CardAnswers, 'answer'>;
  /** A settlement or a QRIS day: its payments. */
  readonly onView?: (() => void) | undefined;
  /** A deposit found missing: the owner's next step for it. */
  readonly onSettle?: (() => void) | undefined;
  /** A payment found missing: cancelled, so the bill is owed again. */
  readonly onVoid?: (() => void) | undefined;
  readonly testID: string;
}): React.JSX.Element {
  const answerButton = (outcome: PaymentCheckOutcome) => (
    <Button
      key={outcome}
      label={tm(CHECK_ANSWER_KEY[outcome])}
      // Every row has its answers: none is filled, so nothing outranks the rest.
      variant="secondary"
      size="compact"
      busy={answering === item.id}
      disabled={answering !== null && answering !== item.id}
      onPress={() => answer(item, outcome, line.title)}
      testID={`${testID}.${outcome}`}
    />
  );
  return (
    <View style={styles.item} testID={testID}>
      <View style={styles.head}>
        <Text style={styles.title}>{line.title}</Text>
        <Amount value={itemAmount(item)} testID={`${testID}.amount`} />
      </View>
      {/* By what, when and its reference on one line, wrapping between whole facts. */}
      <Text style={styles.fact}>{line.facts.join('\u00a0· ')}</Text>
      {line.arrives === null ? null : <Text style={styles.arrives}>{line.arrives}</Text>}
      {line.takenBy === null ? null : <Text style={styles.detail}>{line.takenBy}</Text>}
      {/* A settlement's slip beside Bolusi's sum, with the way into its payments at the end. */}
      {onView === undefined || item.day?.outcome === null ? null : (
        <View style={styles.view}>
          <InlineAction
            action={
              <TextButton
                label={tm('money.checks.qris.view')}
                accessibilityLabel={tm('money.checks.card.view')}
                edge="end"
                onPress={onView}
                testID={`${testID}.view`}
              />
            }
          >
            {line.gap === null ? null : (
              <View style={styles.gap} testID={`${testID}.gap`}>
                <Icon
                  name={line.gap.tone === 'success' ? 'success' : 'warning'}
                  size={16}
                  color={line.gap.tone === 'success' ? color.success : color.danger}
                />
                <Text style={line.gap.tone === 'success' ? styles.same : styles.differs}>
                  {line.gap.text}
                </Text>
              </View>
            )}
          </InlineAction>
        </View>
      )}
      {item.day?.outcome === null ? (
        // A day's QRIS: "Cocok" in its column, and the way into its payments beside it.
        <View style={styles.answers}>
          <ButtonRow>
            {[
              ...line.answers.map(answerButton),
              <Button
                key="view"
                label={tm('money.checks.qris.view')}
                variant="secondary"
                size="compact"
                disabled={onView === undefined}
                onPress={() => onView?.()}
                testID={`${testID}.view`}
              />,
            ]}
          </ButtonRow>
        </View>
      ) : line.answers.length === 0 ? null : line.answers.length > 1 ? (
        // Both answers share the row in equal halves, "Cocok" first, so it sits in one column
        // down the list.
        <View style={styles.answers}>
          <ButtonRow>{line.answers.map(answerButton)}</ButtonRow>
        </View>
      ) : (
        // An answered payment: who answered it and when, with its one way on at the end. One that
        // never came in can also be cancelled, under it.
        <>
          <View style={styles.answered}>
            <View style={styles.checked} testID={`${testID}.checked`}>
              <Icon
                name={line.state === 'missing' ? 'rejected' : 'success'}
                size={16}
                color={line.state === 'missing' ? color.danger : color.success}
              />
              <Text style={styles.checkedText}>{line.checkedBy}</Text>
            </View>
            {line.answers.map(answerButton)}
          </View>
          {onVoid === undefined ? null : (
            <View style={styles.cancel}>
              <TextButton
                label={tm('money.void.save')}
                tone="danger"
                edge="start"
                onPress={onVoid}
                disabled={answering !== null}
                testID={`${testID}.void`}
              />
            </View>
          )}
        </>
      )}
      {onSettle === undefined ? null : (
        <View style={styles.settle}>
          <TextButton
            label={tm('money.checks.settle.action')}
            onPress={onSettle}
            disabled={answering !== null}
            testID={`${testID}.settle`}
          />
        </View>
      )}
    </View>
  );
}

const SETTLE_LABEL = {
  kasbon: 'money.checks.settle.kasbon',
  loss: 'money.checks.settle.loss',
} as const satisfies Record<DepositSettlement, string>;

/**
 * Selesaikan setoran: a deposit the owner found missing becomes a kasbon for whoever deposited it,
 * or the store's loss, with why. It asks once more before it is recorded.
 */
/** An owner settles a deposit found missing, or cash that never reached them. */
export function SettleDepositStep({
  chrome,
  entry,
  accounts,
  onBack,
  onDone,
  testID,
}: {
  readonly chrome: ScreenChrome;
  readonly entry: MoneyEntryRow;
  readonly accounts: readonly PaymentAccountRow[];
  readonly onBack: () => void;
  readonly onDone: (note: string) => void;
  readonly testID: string;
}): React.JSX.Element {
  const form = useSettleDeposit(entry, accounts, onDone);
  const line = checkLine(entry, accounts, null);
  return (
    <FlowScreen
      chrome={chrome}
      title={tm('money.checks.settle.title')}
      dirty={form.reason.trim() !== ''}
      onBack={onBack}
      primaryLabel={form.confirm.label}
      primaryVariant="destructive"
      onPrimary={form.ask}
      primaryDisabled={form.gap !== null}
      primaryHint={form.gap ?? undefined}
      busy={form.runner.busy}
      errorCode={form.runner.errorCode}
      onClearError={form.runner.clearError}
      overlay={
        form.confirming ? (
          <ConfirmSheet
            title={form.confirm.title}
            message={form.confirm.message}
            confirmLabel={form.confirm.label}
            onConfirm={form.save}
            cancelLabel={tm('money.checks.settle.keep')}
            onCancel={form.cancelAsk}
            testID={`${testID}.confirm`}
          />
        ) : null
      }
      testID={testID}
    >
      <View style={styles.head}>
        <Text style={styles.title}>{line.title}</Text>
        <Amount value={entry.amount} />
      </View>
      <Text style={styles.fact}>{line.facts.join('\u00a0· ')}</Text>
      {line.takenBy === null ? null : <Text style={styles.detail}>{line.takenBy}</Text>}
      {form.choices.length < 2 ? null : (
        <View style={styles.field}>
          <SegmentedControl
            options={form.choices.map((value) => ({ value, label: tm(SETTLE_LABEL[value]) }))}
            value={form.choice}
            onChange={form.setChoice}
            size="long"
            testID={`${testID}.choice`}
          />
        </View>
      )}
      <Text style={[styles.fact, styles.field]} testID={`${testID}.hint`}>
        {form.hint}
      </Text>
      <View style={styles.field}>
        <TextInput
          label={tm('money.checks.settle.reason')}
          value={form.reason}
          onChangeText={form.setReason}
          multiline
          maxLength={MAX_REASON}
          testID={`${testID}.reason`}
        />
      </View>
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  item: { paddingVertical: space.md },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  title: { ...type.name, color: color.text, flex: 1 },
  // What the owner looks for on the statement reads at full strength; who took it is quieter.
  fact: { ...type.bodySm, color: color.text, marginTop: space.xs },
  arrives: { ...type.bodySm, fontWeight: '600', color: color.text, marginTop: space.xs },
  detail: { ...type.caption, color: color.textMuted, marginTop: space.xs, flexShrink: 1 },
  cancel: { flexDirection: 'row', marginTop: space.sm },
  checked: { flex: 1, flexDirection: 'row', alignItems: 'flex-start', gap: space.xs },
  gap: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.xs },
  checkedText: { ...type.caption, color: color.textMuted, flexShrink: 1 },
  answers: { marginTop: space.md },
  view: { marginTop: space.xs },
  same: { ...type.bodySm, color: color.success, flexShrink: 1 },
  differs: { ...type.bodySm, fontWeight: '600', color: color.danger, flexShrink: 1 },
  answered: { flexDirection: 'row', alignItems: 'center', gap: space.md, marginTop: space.md },
  more: { marginTop: space.lg },
  banks: { marginBottom: space.md },
  file: { marginBottom: space['2xl'] },
  settle: { alignItems: 'flex-start', marginLeft: -space.sm, marginTop: space.xs },
  field: { marginTop: space.lg },
});
