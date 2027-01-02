/**
 * PaymentLines — taking a payment at the counter on a phone: for each method, its chip, the
 * amount, and what that method needs (cash handed over for the change, an EDC's approval code).
 * "Tambah metode lain" splits the bill. The arithmetic is `paymentEntry`, shared with the PC.
 * A line shows its fields once its method is picked. A field still empty is not an error: the
 * bottom bar's hint says what is missing. Only a value
 * that cannot be right (less cash than the amount) is marked.
 */
import { formatMoney } from '@bolusi/i18n';
import {
  border,
  color,
  ConfirmSheet,
  numeric,
  SegmentedControl,
  space,
  Text,
  TextButton,
  TextInput,
  type,
  CoachedView,
  InlineAction,
} from '@bolusi/ui';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { changeCheckCopy, type ChangeCheck } from '../change-check.js';
import { referenceRequired } from '../constants.js';
import { tm } from '../i18n.js';
import {
  amountUnsaid,
  cashShortcuts,
  changeLooksWrong,
  lineKind,
  methodOffered,
  newPaymentLine,
  NO_METHOD,
  pickedAccount,
  methodChoices,
  stillToPick,
  rupiah,
  DEPOSIT_METHOD,
  type PaymentDeposit,
  type PaymentEntry,
  type PaymentLine,
} from '../payment-entry.js';
import type { PaymentAccountRow } from '../queries.js';

import { AmountField } from './AmountField.js';
import { MethodPicker } from './MethodPicker.js';

export interface PaymentLinesProps {
  readonly lines: readonly PaymentLine[];
  readonly entry: PaymentEntry;
  /** The store's methods besides cash, active and usable here. */
  readonly accounts: readonly PaymentAccountRow[];
  readonly onChange: (lines: readonly PaymentLine[]) => void;
  /** Where a line's key comes from, so a screen keeps keys stable across renders. */
  readonly newKey: () => string;
  /** The customer's deposit, offered as "Titipan" while something is left; absent elsewhere. */
  readonly deposit?: PaymentDeposit | null | undefined;
  /** Cash can be taken; false at a store that has closed. */
  readonly cash?: boolean | undefined;
  /** Paying less than what is due is fine here (a debt paid in part), so its change is final. */
  readonly partial?: boolean | undefined;
  /** Nothing has to be paid here at all, so the last line can be taken back too. */
  readonly optional?: boolean | undefined;
  /** No title stands over the payment: it says itself what the pictures answer. */
  readonly asks?: boolean | undefined;
  readonly testID?: string | undefined;
}

export function PaymentLines({
  lines,
  entry,
  accounts,
  onChange,
  newKey,
  deposit = null,
  cash = true,
  partial = false,
  optional = false,
  asks = false,
  testID = 'money.payment',
}: PaymentLinesProps): React.JSX.Element {
  // Which methods there are does not depend on the line.
  const { methods } = methodChoices(NO_METHOD, accounts, deposit, cash);
  const labelOf = (account: string) =>
    accounts.find((row) => `account:${row.id}` === account)?.name ??
    methods.find((method) => method.account === account)?.label ??
    tm('money.method.cash');
  const [amountShown, setAmountShown] = useState(false);
  const unsaid = !partial && !optional && !amountShown && amountUnsaid(lines, entry, accounts);
  // Another method is offered once every line has its own.
  const anyUnpicked = lines.some((line) => stillToPick(line.account, accounts));
  const overDeposit = Object.values(entry.problems).includes('deposit');
  const set = (key: string, patch: Partial<PaymentLine>) =>
    onChange(lines.map((line) => (line.key === key ? { ...line, ...patch } : line)));

  return (
    <View style={styles.lines} testID={testID}>
      {lines.map((line, index) => {
        const id = `${testID}.line${String(index)}`;
        const account = pickedAccount(line.account, accounts);
        // Nothing picked yet, or a method switched off since it was: no chip is on, and it asks.
        const unpicked = stillToPick(account, accounts);
        const choices = methodChoices(account, accounts, deposit, cash);
        const offered = unpicked || methodOffered(account, accounts, deposit);
        const fromDeposit = account === DEPOSIT_METHOD;
        const kind = lineKind(account, accounts);
        const problem = entry.problems[line.key];
        const amount = Number(line.amount === '' ? 0 : line.amount);
        const tendered = Number(line.tendered === '' ? 0 : line.tendered);
        const big = changeLooksWrong(tendered, amount);
        const depositNote =
          fromDeposit && deposit !== null && problem !== 'deposit'
            ? tm('money.pay.depositLeft', { amount: formatMoney(deposit.left) })
            : null;
        const canRemove = lines.length > 1 || optional;
        const remove = (
          <TextButton
            label={tm('money.pay.remove')}
            // Named by its method once there is one; never a method not picked yet.
            accessibilityLabel={
              unpicked
                ? tm('money.pay.removeUnpicked')
                : tm('money.pay.removeLabel', { method: labelOf(account) })
            }
            // Taking back a line not yet saved loses nothing: a plain action, not a red one.
            onPress={() => onChange(lines.filter((other) => other.key !== line.key))}
            testID={`${id}.remove`}
          />
        );
        const pick = (picked: string) =>
          set(line.key, {
            account: picked,
            // From the deposit, never more than is left of it.
            ...(picked === DEPOSIT_METHOD && deposit !== null
              ? (rupiah(line.amount) ?? 0) > deposit.left
                ? { amount: String(deposit.left) }
                : {}
              : {}),
            tendered: '',
            reference: '',
          });
        return (
          <View key={line.key} style={[styles.line, index > 0 && styles.nextLine]} testID={id}>
            {methods.length > 1 || !offered ? (
              <MethodPicker
                choices={choices}
                onPick={pick}
                question={
                  index > 0 ? tm('money.pay.methodRest') : asks ? tm('money.pay.method') : undefined
                }
                testID={id}
              />
            ) : (
              // The only way there is: named, as "Dibayar dengan" over it promises.
              <Text style={styles.only} testID={`${id}.method`}>
                {methods[0]?.label}
              </Text>
            )}
            {/* Said, not asked: one box is left, for the money the customer hands over. */}
            {unsaid ? (
              <InlineAction
                action={
                  <TextButton
                    label={tm('money.pay.amountChange')}
                    onPress={() => setAmountShown(true)}
                    testID={`${id}.amountChange`}
                  />
                }
              >
                <Text style={styles.said}>
                  {tm('money.pay.amount')} <Text style={styles.saidSum}>{formatMoney(amount)}</Text>
                </Text>
              </InlineAction>
            ) : null}
            {/* Until a method is picked there is nothing to fill in; the bottom bar asks for it. */}
            {unpicked || unsaid ? null : (
              <AmountField
                label={tm(partial ? 'money.pay.amountPart' : 'money.pay.amount')}
                digits={line.amount}
                onChange={(amount) => set(line.key, { amount, amountTyped: true })}
                errorMessage={
                  problem === 'deposit' && deposit !== null
                    ? tm('money.pay.problem.deposit', { amount: formatMoney(deposit.left) })
                    : undefined
                }
                testID={`${id}.amount`}
              />
            )}
            {unpicked ? null : !offered ? (
              <Text style={styles.problem} testID={`${id}.methodGone`}>
                {tm('money.pay.problem.method')}
              </Text>
            ) : kind === 'deposit' ? null : kind === 'cash' ? (
              <View style={styles.field}>
                <AmountField
                  label={tm('money.pay.tendered')}
                  digits={line.tendered}
                  onChange={(typed) => set(line.key, { tendered: typed })}
                  errorMessage={
                    problem === 'tendered' ? tm('money.pay.problem.tendered') : undefined
                  }
                  testID={`${id}.tendered`}
                />
                {amount > 0 ? (
                  <SegmentedControl
                    size="compact"
                    options={cashShortcuts(amount).map((shortcut) => ({
                      value: shortcut.tendered,
                      label: shortcut.label,
                    }))}
                    value={line.tendered}
                    onChange={(typed) => set(line.key, { tendered: typed })}
                    testID={`${id}.handed`}
                  />
                ) : null}
                {/* Handed over exactly: no change to give, so nothing to say. Nor while the payment is short:
                    what is over goes to the rest first. */}
                {(partial || entry.remaining === 0) &&
                line.tendered !== '' &&
                tendered > amount &&
                amount > 0 ? (
                  <View>
                    <CoachedView style={styles.changeRow} testID={`${id}.changeRow`}>
                      <Text style={[styles.changeLabel, big && styles.changeWarn]}>
                        {tm('money.pay.change')}
                      </Text>
                      <Text
                        style={[styles.changeValue, big && styles.changeWarn]}
                        testID={`${id}.change`}
                      >
                        {formatMoney(tendered - amount)}
                      </Text>
                    </CoachedView>
                    {/* Change of a whole note or more is far more often a mistyped zero. */}
                    {big ? (
                      <Text style={styles.changeBig} testID={`${id}.changeBig`}>
                        {tm('money.pay.changeBig')}
                      </Text>
                    ) : null}
                  </View>
                ) : null}
              </View>
            ) : (
              <View style={styles.field}>
                <TextInput
                  label={tm(
                    referenceRequired(kind) ? 'money.pay.approvalCode' : 'money.pay.reference',
                  )}
                  value={line.reference}
                  onChangeText={(reference) => set(line.key, { reference })}
                  autoCorrect={false}
                  autoCapitalize="characters"
                  testID={`${id}.reference`}
                />
              </View>
            )}
            {depositNote === null ? (
              canRemove ? (
                <View style={styles.lineAction}>{remove}</View>
              ) : null
            ) : (
              <InlineAction action={canRemove ? remove : null}>
                <Text style={styles.note} testID={`${id}.depositLeft`}>
                  {depositNote}
                </Text>
              </InlineAction>
            )}
          </View>
        );
      })}
      {entry.remaining > 0 && lines.length > 0 && lines.length < 10 ? (
        <View style={styles.remaining}>
          <Text style={styles.remainingText} testID={`${testID}.remaining`}>
            {tm('money.pay.remaining', { amount: formatMoney(entry.remaining) })}
          </Text>
        </View>
      ) : null}
      {/* Too much from a deposit is said on its line, once. */}
      {entry.overpaid > 0 && !overDeposit ? (
        <Text style={styles.overpaid} testID={`${testID}.overpaid`}>
          {tm('money.pay.overpaid', { amount: formatMoney(entry.overpaid) })}
        </Text>
      ) : null}
      {methods.length > 1 &&
      lines.length < 10 &&
      !anyUnpicked &&
      // Nothing left to pay: there is nothing to split.
      (entry.paid > 0 || entry.remaining > 0) ? (
        <View style={styles.add}>
          <TextButton
            label={tm('money.pay.addMethod')}
            icon="add"
            onPress={() => {
              // The new line waits for its method too: nothing is guessed for the counter.
              onChange([...lines, newPaymentLine(newKey(), entry.remaining)]);
            }}
            testID={`${testID}.add`}
          />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  lines: { gap: space.xl },
  line: { gap: space.md },
  said: { ...type.bodySm, color: color.textMuted },
  saidSum: { ...type.bodyBold, color: color.text },
  only: { ...type.bodyBold, color: color.text },
  // A split's later methods sit under a hairline, so each reads as its own payment.
  nextLine: {
    paddingTop: space.xl,
    borderTopWidth: border.hairline,
    borderTopColor: color.border,
  },
  lineAction: { alignItems: 'flex-start', marginLeft: -space.sm, marginTop: -space.sm },
  field: { gap: space.sm },
  changeRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: space.md,
  },
  changeLabel: { ...type.bodySm, color: color.textMuted, flexShrink: 1 },
  changeValue: { ...type.bodyBold, color: color.text, ...numeric },
  changeWarn: { color: color.warning },
  changeBig: { ...type.bodySm, color: color.warning },
  note: { ...type.bodySm, color: color.textMuted },
  remaining: { marginTop: -space.md },
  remainingText: { ...type.bodySm, fontWeight: '600', color: color.warning },
  overpaid: { ...type.bodySm, color: color.danger, marginTop: -space.md },
  problem: { ...type.bodySm, color: color.danger },
  // The text, not the hit box, lines up with the fields above.
  add: { alignItems: 'flex-start', marginLeft: -space.sm, marginTop: -space.md },
});

/** Asks before saving a payment whose change looks wrong (`useChangeCheck`); a screen overlay. */
export function ChangeCheckSheet({
  check,
  testID,
}: {
  readonly check: ChangeCheck;
  readonly testID: string;
}): React.JSX.Element | null {
  if (check.asking === null) return null;
  const copy = changeCheckCopy(check.asking);
  return (
    <ConfirmSheet
      title={copy.title}
      message={copy.message}
      confirmLabel={copy.confirm}
      tone="primary"
      onConfirm={check.confirm}
      cancelLabel={copy.keep}
      onCancel={check.cancel}
      testID={`${testID}.changeCheck`}
    />
  );
}
