/**
 * PaymentLines — taking a payment at the counter on a phone: for each method, its chip, the
 * amount, and what that method needs (cash handed over for the change, an EDC's approval code).
 * "Tambah metode lain" splits the bill. The arithmetic is `paymentEntry`, shared with the PC.
 * A line shows its fields once its method is picked. A field still empty is not an error: the
 * bottom bar's hint says what is missing. Only a value
 * that cannot be right (less cash than the amount) is marked. On a QRIS method connected to Xendit
 * the line shows its QR instead (`qris`, QrisSheet), unless the counter takes it by hand.
 */
import { formatMoney } from '@bolusi/i18n';
import { QRIS_MIN_AMOUNT } from '@bolusi/schemas';
import {
  border,
  Button,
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
} from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import { changeCheckCopy, type ChangeCheck } from '../change-check.js';
import { referenceRequired } from '../constants.js';
import { tm } from '../i18n.js';
import {
  cashShortcuts,
  changeLooksWrong,
  lineKind,
  methodOffered,
  newPaymentLine,
  NO_METHOD,
  pickedAccount,
  paidByQr,
  paymentMethods,
  rupiah,
  DEPOSIT_METHOD,
  type PaymentDeposit,
  type PaymentEntry,
  type PaymentLine,
} from '../payment-entry.js';
import type { PaymentAccountRow } from '../queries.js';
import { qrAmountOk, unresolvedText, type QrisCheckout } from '../qris-hooks.js';

import { AmountField } from './AmountField.js';

export interface PaymentLinesProps {
  readonly lines: readonly PaymentLine[];
  readonly entry: PaymentEntry;
  /** The store's methods besides cash, active and usable here. */
  readonly accounts: readonly PaymentAccountRow[];
  readonly onChange: (lines: readonly PaymentLine[]) => void;
  /** Where a line's key comes from, so a screen keeps keys stable across renders. */
  readonly newKey: () => string;
  /** QRIS through Xendit; absent where payments are only taken by hand. */
  readonly qris?: QrisCheckout | undefined;
  /** The customer's deposit, offered as "Titipan" while something is left; absent elsewhere. */
  readonly deposit?: PaymentDeposit | null | undefined;
  /** Cash can be taken; false at a store that has closed. */
  readonly cash?: boolean | undefined;
  /** Paying less than what is due is fine here (a debt paid in part), so its change is final. */
  readonly partial?: boolean | undefined;
  /** Nothing has to be paid here at all, so the last line can be taken back too. */
  readonly optional?: boolean | undefined;
  readonly testID?: string | undefined;
}

/** What came in by QR, and the QRs the customer can still pay: each shown again or cancelled. */
export function QrisNotes({
  qris,
  testID,
}: {
  readonly qris: QrisCheckout;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <>
      {qris.received > 0 ? (
        <Text style={styles.received} testID={`${testID}.qrisReceived`}>
          {tm('money.qris.received', { amount: formatMoney(qris.received) })}
        </Text>
      ) : null}
      {qris.unresolved.map((stray, index) => (
        <View
          key={stray.charge.id}
          style={styles.stray}
          testID={`${testID}.qrisUnresolved${index === 0 ? '' : String(index)}`}
        >
          <Text style={styles.unresolved}>{unresolvedText(stray.charge.amount)}</Text>
          {stray.cancelFailed ? (
            <Text style={styles.problem}>{tm('money.qris.cancelFailed')}</Text>
          ) : null}
          <View style={styles.strayActions}>
            <TextButton
              label={tm('money.qris.show')}
              disabled={stray.cancelling}
              onPress={() => qris.showAgain(stray.charge.id)}
              testID={`${testID}.showAgain${index === 0 ? '' : String(index)}`}
            />
            <TextButton
              label={tm(
                stray.cancelling
                  ? 'money.qris.cancelling'
                  : stray.cancelFailed
                    ? 'money.qris.retry'
                    : 'money.qris.cancelQr',
              )}
              tone="danger"
              disabled={stray.cancelling}
              onPress={() => qris.cancel(stray.charge.id)}
              testID={`${testID}.cancelQr${index === 0 ? '' : String(index)}`}
            />
            {stray.cancelFailed ? (
              <TextButton
                label={tm('money.qris.letGo')}
                onPress={() => qris.letGo(stray.charge.id)}
                testID={`${testID}.letGo${index === 0 ? '' : String(index)}`}
              />
            ) : null}
          </View>
        </View>
      ))}
    </>
  );
}

export function PaymentLines({
  lines,
  entry,
  accounts,
  onChange,
  newKey,
  qris,
  deposit = null,
  cash = true,
  partial = false,
  optional = false,
  testID = 'money.payment',
}: PaymentLinesProps): React.JSX.Element {
  const methods = paymentMethods(accounts, deposit, cash);
  const labelOf = (account: string) =>
    methods.find((method) => method.account === account)?.label ?? tm('money.method.cash');
  // Another method is offered once every line has its own.
  const anyUnpicked = lines.some((line) => pickedAccount(line.account, accounts) === NO_METHOD);
  const overDeposit = Object.values(entry.problems).includes('deposit');
  const set = (key: string, patch: Partial<PaymentLine>) =>
    onChange(lines.map((line) => (line.key === key ? { ...line, ...patch } : line)));

  return (
    <View style={styles.lines} testID={testID}>
      {qris === undefined ? null : <QrisNotes qris={qris} testID={testID} />}
      {lines.map((line, index) => {
        const id = `${testID}.line${String(index)}`;
        const account = pickedAccount(line.account, accounts);
        // Nothing picked yet, or a method switched off since it was: no chip is on, and it asks.
        const unpicked = account === NO_METHOD;
        const offered = unpicked || methodOffered(account, accounts, deposit);
        const fromDeposit = account === DEPOSIT_METHOD;
        const kind = lineKind(account, accounts);
        const problem = entry.problems[line.key];
        const amount = Number(line.amount === '' ? 0 : line.amount);
        const tendered = Number(line.tendered === '' ? 0 : line.tendered);
        const big = changeLooksWrong(tendered, amount);
        const connected = qris?.qrAccounts.has(account) === true;
        const byQr = connected && paidByQr(line, qris.qrAccounts);
        return (
          <View key={line.key} style={[styles.line, index > 0 && styles.nextLine]} testID={id}>
            {methods.length > 1 || !offered ? (
              <SegmentedControl
                options={methods.map((method) => ({ value: method.account, label: method.label }))}
                value={account}
                onChange={(picked) =>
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
                    qr: undefined,
                    manual: false,
                  })
                }
                testID={`${id}.method`}
              />
            ) : (
              // The only way there is: named, as "Dibayar dengan" over it promises.
              <Text style={styles.only} testID={`${id}.method`}>
                {methods[0]?.label}
              </Text>
            )}
            {/* Until a method is picked there is nothing to fill in; the bottom bar asks for it. */}
            {unpicked ? null : (
              <AmountField
                label={tm('money.pay.amount')}
                digits={line.amount}
                onChange={(amount) => set(line.key, { amount, amountTyped: true })}
                testID={`${id}.amount`}
              />
            )}
            {unpicked ? null : !offered ? (
              <Text style={styles.problem} testID={`${id}.methodGone`}>
                {tm('money.pay.problem.method')}
              </Text>
            ) : fromDeposit && deposit !== null && problem === 'deposit' ? (
              <Text
                style={problem === 'deposit' ? styles.problem : styles.qrNote}
                testID={`${id}.depositLeft`}
              >
                {tm(problem === 'deposit' ? 'money.pay.problem.deposit' : 'money.pay.depositLeft', {
                  amount: formatMoney(deposit.left),
                })}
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
            ) : byQr ? (
              <View style={styles.qr}>
                <Button
                  label={tm('money.qris.show')}
                  variant="secondary"
                  size="compact"
                  disabled={!qrAmountOk(line) || entry.overpaid > 0}
                  onPress={() => qris.show(line.key)}
                  testID={`${id}.showQr`}
                />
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
                {connected && line.manual !== true ? (
                  <Text style={styles.qrNote} testID={`${id}.qrMinimum`}>
                    {tm('money.qris.minimum', { amount: formatMoney(QRIS_MIN_AMOUNT) })}
                  </Text>
                ) : connected ? (
                  <View style={styles.lineAction}>
                    <TextButton
                      label={tm('money.qris.useQr')}
                      onPress={() => qris.useQr(line.key)}
                      testID={`${id}.useQr`}
                    />
                  </View>
                ) : null}
              </View>
            )}
            {lines.length > 1 || optional ? (
              <View style={styles.lineAction}>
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
              </View>
            ) : null}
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
      // Nothing left to pay (a QR took it all): there is nothing to split.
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
  qr: { gap: space.sm, alignItems: 'flex-start' },
  qrNote: { ...type.bodySm, color: color.textMuted },
  received: { ...type.bodySm, color: color.success },
  unresolved: { ...type.bodySm, color: color.warning },
  stray: { gap: space.xs },
  // The text, not the hit box, lines up with the line above.
  strayActions: { flexDirection: 'row', flexWrap: 'wrap', marginLeft: -space.sm },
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
