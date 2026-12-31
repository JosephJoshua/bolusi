/**
 * File catatan bank on a phone: which account the downloaded statement is of, the file, then how many
 * payments it proves, with those it does not, so one tap ticks the proved ones off.
 */
import { formatMoney } from '@bolusi/i18n';
import {
  Amount,
  AmountRow,
  Button,
  Icon,
  InlineAction,
  LoadingState,
  RevealWhen,
  Rows,
  SegmentedControl,
  TextButton,
  color,
  numeric,
  space,
  type,
  Text,
} from '@bolusi/ui';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { FlowScreen, Section, type ScreenChrome } from '../../screen-kit/screens/views.js';

import { tm } from '../i18n.js';
import { useMethodAccess } from '../methods.js';
import {
  lineNote,
  lineWords,
  useStatementCheck,
  type BalanceView,
  type StatementRow,
  type UnknownLine,
} from '../statement-check.js';
import type { StatementLine } from '../statement.js';

import type { PaymentAccountRow } from '../queries.js';

import { BankLineStep } from './BankLine.js';
import { PaymentMethodForm } from './PaymentMethods.js';

export function StatementCheckStep({
  chrome,
  now,
  bankId = null,
  onBack,
  onDone,
  testID,
}: {
  readonly chrome: ScreenChrome;
  readonly now: () => number;
  /** The bank account being checked, picked already; null where none is. */
  readonly bankId?: string | null | undefined;
  readonly onBack: () => void;
  readonly onDone: (note: string) => void;
  readonly testID: string;
}): React.JSX.Element {
  const check = useStatementCheck(now, onDone, bankId);
  const { result, runner, bank, banks, pick } = check;
  const count = result?.found.length ?? 0;
  const [listed, setListed] = useState(false);
  const [adding, setAdding] = useState(false);
  const [linking, setLinking] = useState<PaymentAccountRow | null>(null);
  const [noting, setNoting] = useState<StatementLine | null>(null);
  const access = useMethodAccess();
  const mayAdd = access.store || access.central;
  const primary = !check.ready
    ? {}
    : banks.length === 0
      ? mayAdd
        ? { primaryLabel: tm('money.statement.addAccount'), onPrimary: () => setAdding(true) }
        : {}
      : count > 0
        ? {
            primaryLabel: check.progress ?? tm('money.statement.save', { count }),
            onPrimary: check.save,
          }
        : result !== null
          ? { primaryLabel: tm('money.statement.byHand'), onPrimary: onBack }
          : {
              primaryLabel: tm(
                check.problem === null ? 'money.statement.pick' : 'money.statement.pickOther',
              ),
              onPrimary: pick,
              primaryDisabled: bank === null,
              primaryHint: bank === null ? tm('money.statement.accountFirst') : undefined,
            };
  // Adding the missing account comes back here with it.
  if (adding) {
    const back = (): void => setAdding(false);
    return <PaymentMethodForm chrome={chrome} firstKind="transfer" onDone={back} onCancel={back} />;
  }
  // Its bank account said, the file is read again with its money.
  if (linking !== null) {
    const back = (): void => setLinking(null);
    return (
      <PaymentMethodForm
        chrome={chrome}
        account={linking}
        onDone={() => {
          check.again();
          back();
        }}
        onCancel={back}
      />
    );
  }
  const unsaid = <Unsaid check={check} onPick={setLinking} testID={`${testID}.unsaid`} />;
  if (noting !== null && bank !== null) {
    return (
      <BankLineStep
        chrome={chrome}
        line={noting}
        account={bank}
        now={now}
        onBack={() => setNoting(null)}
        onDone={(words) => {
          check.noteLine(noting, words);
          setNoting(null);
        }}
        testID={`${testID}.line`}
      />
    );
  }
  return (
    <FlowScreen
      chrome={chrome}
      title={tm('money.statement.title')}
      // From a result, back to choosing another file.
      dirty={false}
      onBack={result === null ? onBack : check.again}
      {...primary}
      busy={runner.busy}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      // The result starts at its heading, wherever the choices were scrolled to.
      scrollKey={result === null ? 'pick' : 'result'}
      testID={testID}
    >
      {!check.ready ? (
        <LoadingState testID={`${testID}.loading`} />
      ) : banks.length === 0 ? (
        <Text style={styles.body} testID={`${testID}.noAccount`}>
          {tm(mayAdd ? 'money.statement.noAccount' : 'money.statement.noAccountAsk')}
        </Text>
      ) : result === null ? (
        <View>
          {check.problem === null ? null : (
            <Text accessibilityRole="alert" style={styles.problem} testID={`${testID}.problem`}>
              {check.problem}
            </Text>
          )}
          {(['stepDownload', 'stepPick'] as const).map((step, index) => (
            <View key={step} style={styles.step}>
              <Text style={styles.number}>{`${String(index + 1)}.`}</Text>
              <Text style={styles.stepText}>{tm(`money.statement.${step}`)}</Text>
            </View>
          ))}
          <Text style={styles.muted}>{tm('money.statement.private')}</Text>
          <Text style={styles.label}>
            {tm(banks.length === 1 ? 'money.statement.account' : 'money.statement.which')}
          </Text>
          {banks.length === 1 ? (
            <Text style={styles.only}>{bank?.name}</Text>
          ) : (
            <SegmentedControl
              options={banks.map(({ id, name }) => ({ value: id, label: name }))}
              value={bank?.id ?? ''}
              onChange={check.setBank}
              testID={`${testID}.account`}
            />
          )}
          {check.sharedNote === null ? null : (
            <Text style={styles.muted} testID={`${testID}.shared`}>
              {check.sharedNote}
            </Text>
          )}
          {check.includes === null ? null : (
            <Text style={styles.muted} testID={`${testID}.includes`}>
              {tm('money.statement.includes', { names: check.includes })}
            </Text>
          )}
          {unsaid}
        </View>
      ) : (
        <View>
          <Text accessibilityRole="header" style={styles.heading} testID={`${testID}.heading`}>
            {check.heading}
          </Text>
          <InlineAction
            action={
              <TextButton
                label={tm('money.statement.change')}
                edge="end"
                onPress={() => pick?.()}
                disabled={runner.busy}
                testID={`${testID}.other`}
              />
            }
          >
            <Text style={styles.muted}>{check.period}</Text>
          </InlineAction>
          {check.othersNote === null ? null : (
            <Text style={styles.scope} testID={`${testID}.othersNote`}>
              {check.othersNote}
            </Text>
          )}
          {check.behind === null ? null : (
            <View style={[styles.state, styles.behind]}>
              <Icon name="warning" size={16} color={color.warning} />
              <Text style={styles.hint}>{check.behind}</Text>
            </View>
          )}
          {check.leftOut === null ? null : (
            <Text style={styles.muted} testID={`${testID}.leftOut`}>
              {check.leftOut}
            </Text>
          )}
          {unsaid}
          {check.balance?.agrees !== false ? null : (
            <View style={[styles.state, styles.behind]}>
              <Icon name="warning" size={16} color={color.warning} />
              <Text style={styles.verdictText} testID={`${testID}.apart`}>
                {check.balance.words}
              </Text>
            </View>
          )}
          {check.matched === null ? null : (
            <View testID={`${testID}.found`}>
              <InlineAction
                action={
                  <TextButton
                    label={tm(listed ? 'money.statement.hide' : 'money.statement.show')}
                    edge="end"
                    onPress={() => setListed(!listed)}
                    testID={`${testID}.found.show`}
                  />
                }
              >
                <View style={styles.state}>
                  <Icon name="success" size={16} color={color.success} />
                  <Text style={styles.matched}>{check.matched}</Text>
                </View>
              </InlineAction>
              {listed ? <Payments rows={result.found} testID={`${testID}.found`} /> : null}
            </View>
          )}
          <Left
            missing
            title={tm('money.statement.absent')}
            hint={tm('money.statement.absentHint')}
            rows={result.absent}
            testID={`${testID}.absent`}
          />
          <Left
            title={tm('money.statement.rest')}
            hint={tm('money.statement.restHint')}
            rows={result.rest}
            testID={`${testID}.rest`}
          />
          {check.balance === null ? null : (
            <RevealWhen token={check.recorded}>
              <Balance check={check} balance={check.balance} testID={`${testID}.balance`} />
              <UnknownLines
                lines={check.balance.unknown}
                busy={runner.busy}
                onNote={setNoting}
                testID={`${testID}.unknown`}
              />
            </RevealWhen>
          )}
        </View>
      )}
    </FlowScreen>
  );
}

/** The QRIS and card machines nobody said an account of, and where to say it. */
function Unsaid({
  check: { unsaid, runner },
  onPick,
  testID,
}: {
  readonly check: Pick<ReturnType<typeof useStatementCheck>, 'unsaid' | 'runner'>;
  readonly onPick: (method: PaymentAccountRow) => void;
  readonly testID: string;
}): React.JSX.Element | null {
  if (unsaid === null) return null;
  const { words, fix } = unsaid;
  const said = (
    <View style={styles.state}>
      <Icon name="warning" size={16} color={color.warning} />
      <Text style={styles.hint} testID={testID}>
        {words}
      </Text>
    </View>
  );
  if (fix === null) return said;
  return (
    <View style={styles.unsaid}>
      {said}
      <Button
        label={tm('money.statement.pickAccount', { name: fix.name })}
        variant="secondary"
        size="compact"
        onPress={() => onPick(fix)}
        disabled={runner.busy}
        testID={`${testID}.pick`}
      />
    </View>
  );
}

/** The account's balance at the bank beside the books', and what they come to. */
function Balance({
  check,
  balance,
  testID,
}: {
  readonly check: Pick<ReturnType<typeof useStatementCheck>, 'recordStart' | 'runner'>;
  readonly balance: BalanceView;
  readonly testID: string;
}): React.JSX.Element {
  const { agrees, rows, start } = balance;
  return (
    <Section title={tm('money.statement.balance.title')} note={balance.asOf} testID={testID}>
      <Rows>
        {rows.map((row) => (
          <AmountRow
            key={row.id}
            label={row.label}
            value={row.value}
            testID={`${testID}.${row.id}`}
          />
        ))}
      </Rows>
      <View style={[styles.state, styles.verdict]}>
        <Icon
          name={agrees === true ? 'success' : 'warning'}
          size={16}
          color={agrees === true ? color.success : color.warning}
        />
        <Text
          style={agrees === null ? styles.hint : styles.verdictText}
          testID={`${testID}.verdict`}
        >
          {balance.words}
        </Text>
      </View>
      {balance.unexplained === null ? null : (
        <Text style={styles.muted}>{balance.unexplained}</Text>
      )}
      {start === null ? null : (
        <View style={styles.start}>
          <Button
            label={tm('money.statement.balance.start', { amount: formatMoney(start) })}
            onPress={check.recordStart}
            disabled={check.runner.busy}
            testID={`${testID}.start`}
          />
          <Text style={styles.muted}>{tm('money.statement.balance.startHint')}</Text>
        </View>
      )}
    </Section>
  );
}

/** The bank's lines the books know nothing of, each with "Catat". */
function UnknownLines({
  lines,
  busy,
  onNote,
  testID,
}: {
  readonly lines: readonly UnknownLine[];
  readonly busy: boolean;
  readonly onNote: (line: StatementLine) => void;
  readonly testID: string;
}): React.JSX.Element | null {
  if (lines.length === 0) return null;
  return (
    <Section
      title={tm('money.statement.unknown.title')}
      count={lines.length}
      note={tm('money.statement.unknown.hint')}
      testID={testID}
    >
      <Rows>
        {lines.map((line) => {
          const words = lineWords(line);
          const said = lineNote(line);
          return (
            <View key={line.at} style={styles.item} testID={`${testID}.${String(line.at)}`}>
              <InlineAction
                action={
                  line.is !== null ? null : (
                    <TextButton
                      label={tm('money.statement.unknown.note')}
                      accessibilityLabel={tm('money.statement.unknown.noteLabel', words)}
                      edge="end"
                      onPress={() => onNote(line)}
                      disabled={busy}
                      testID={`${testID}.${String(line.at)}.note`}
                    />
                  )
                }
              >
                <Text style={styles.lineAmount}>{words.amount}</Text>
                <Text style={styles.fact}>{words.text}</Text>
                <Text style={styles.detail}>{words.day}</Text>
                {said === null ? null : <Text style={styles.fact}>{said}</Text>}
              </InlineAction>
            </View>
          );
        })}
      </Rows>
    </Section>
  );
}

function Left({
  missing = false,
  title,
  hint,
  rows,
  testID,
}: {
  readonly missing?: boolean;
  readonly title: string;
  readonly hint: string;
  readonly rows: readonly StatementRow[];
  readonly testID: string;
}): React.JSX.Element | null {
  if (rows.length === 0) return null;
  return (
    <Section title={title} count={rows.length} testID={testID}>
      <View style={styles.state}>
        <Icon
          name={missing ? 'rejected' : 'pending'}
          size={16}
          color={missing ? color.danger : color.textMuted}
        />
        <Text style={styles.hint}>{hint}</Text>
      </View>
      <Payments rows={rows} testID={testID} />
    </Section>
  );
}

function Payments({
  rows,
  testID,
}: {
  readonly rows: readonly StatementRow[];
  readonly testID: string;
}): React.JSX.Element {
  return (
    <Rows>
      {rows.map(({ entry, line }) => (
        <View key={entry.id} style={styles.item} testID={`${testID}.${entry.id}`}>
          <View style={styles.head}>
            <Text style={styles.title}>{line.title}</Text>
            <Amount value={entry.amount} />
          </View>
          <Text style={styles.fact}>{line.facts.join('\u00a0· ')}</Text>
          {line.takenBy === null ? null : <Text style={styles.detail}>{line.takenBy}</Text>}
        </View>
      ))}
    </Rows>
  );
}

const styles = StyleSheet.create({
  body: { ...type.body, color: color.text },
  muted: { ...type.bodySm, color: color.textMuted, marginTop: space.xs },
  scope: { ...type.bodySm, color: color.text, marginTop: space.xs, marginBottom: space.sm },
  behind: { marginTop: space.xs, marginBottom: space.sm },
  problem: { ...type.body, fontWeight: '600', color: color.danger, marginBottom: space.lg },
  label: { ...type.bodySm, color: color.textMuted, marginTop: space.lg, marginBottom: space.sm },
  only: { ...type.bodyBold, color: color.text },
  heading: { ...type.title, color: color.text },
  step: { flexDirection: 'row', gap: space.sm, marginBottom: space.sm },
  number: { ...type.bodyBold, color: color.primary },
  stepText: { ...type.body, color: color.text, flex: 1 },
  unsaid: { gap: space.md },
  state: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  matched: { ...type.bodyBold, color: color.success, flexShrink: 1 },
  hint: { ...type.bodySm, color: color.textMuted, marginBottom: space.xs, flex: 1 },
  item: { paddingVertical: space.md },
  verdict: { marginTop: space.sm },
  verdictText: { ...type.bodyBold, color: color.text, flex: 1 },
  start: { marginTop: space.md },
  lineAmount: { ...type.name, ...numeric, color: color.text },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  title: { ...type.name, color: color.text, flex: 1 },
  fact: { ...type.bodySm, color: color.text, marginTop: space.xs },
  detail: { ...type.caption, color: color.textMuted, marginTop: space.xs },
});
