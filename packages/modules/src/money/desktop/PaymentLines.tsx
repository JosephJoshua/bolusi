/**
 * PaymentLines — taking a payment at the counter PC: the phone's step (money/screens) in the
 * desktop's denser form, over the same `paymentEntry` arithmetic. Each method is a row of chips,
 * then its amount beside what that method needs (cash handed over, an EDC's approval code). On a
 * QRIS method connected to Xendit that is the QR instead (`qris`, QrisDialog).
 */
import { formatMoney, t } from '@bolusi/i18n';
import { QRIS_MIN_AMOUNT } from '@bolusi/schemas';
import { Button, ConfirmDialog, Segmented, TextField } from '@bolusi/ui-web';
import { Plus, QrCode } from 'lucide-react';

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
import { focusSoon } from '../../screen-kit/desktop/index.js';

import { AmountField } from './parts.js';

export interface PaymentLinesProps {
  readonly lines: readonly PaymentLine[];
  readonly entry: PaymentEntry;
  readonly accounts: readonly PaymentAccountRow[];
  readonly onChange: (lines: readonly PaymentLine[]) => void;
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
  readonly testId?: string | undefined;
}

/** What came in by QR, and the QRs the customer can still pay: each shown again or cancelled. */
export function QrisNotes({
  qris,
  testId,
}: {
  readonly qris: QrisCheckout;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <>
      {qris.received > 0 ? (
        <p className="text-body text-success" data-testid={`${testId}.qrisReceived`}>
          {tm('money.qris.received', { amount: formatMoney(qris.received) })}
        </p>
      ) : null}
      {qris.unresolved.map((stray, index) => {
        const suffix = index === 0 ? '' : String(index);
        return (
          <div
            key={stray.charge.id}
            className="flex flex-wrap items-center gap-x-3 gap-y-1"
            data-testid={`${testId}.qrisUnresolved${suffix}`}
          >
            <p className="text-body text-warning">{unresolvedText(stray.charge.amount)}</p>
            {stray.cancelFailed ? (
              <p className="text-small text-danger">{tm('money.qris.cancelFailed')}</p>
            ) : null}
            <div className="flex gap-2">
              <Button
                label={tm('money.qris.show')}
                variant="text"
                edge="start"
                size="sm"
                disabled={stray.cancelling}
                onClick={() => qris.showAgain(stray.charge.id)}
                data-testid={`${testId}.showAgain${suffix}`}
              />
              <Button
                label={tm(
                  stray.cancelling
                    ? 'money.qris.cancelling'
                    : stray.cancelFailed
                      ? 'money.qris.retry'
                      : 'money.qris.cancelQr',
                )}
                variant="dangerText"
                size="sm"
                busy={stray.cancelling}
                onClick={() => qris.cancel(stray.charge.id)}
                data-testid={`${testId}.cancelQr${suffix}`}
              />
              {stray.cancelFailed ? (
                <Button
                  label={tm('money.qris.letGo')}
                  variant="text"
                  size="sm"
                  onClick={() => qris.letGo(stray.charge.id)}
                  data-testid={`${testId}.letGo${suffix}`}
                />
              ) : null}
            </div>
          </div>
        );
      })}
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
  testId = 'money.desk.payment',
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
    <div className="flex flex-col gap-4" data-testid={testId}>
      {qris === undefined ? null : <QrisNotes qris={qris} testId={testId} />}
      {lines.map((line, index) => {
        const id = `${testId}.line${String(index)}`;
        const account = pickedAccount(line.account, accounts);
        // Nothing picked yet, or a method switched off since it was: no chip is on, and it asks.
        const unpicked = account === NO_METHOD;
        const offered = unpicked || methodOffered(account, accounts, deposit);
        const fromDeposit = account === DEPOSIT_METHOD;
        const kind = lineKind(account, accounts);
        const amount = Number(line.amount === '' ? 0 : line.amount);
        const tendered = Number(line.tendered === '' ? 0 : line.tendered);
        const connected = qris?.qrAccounts.has(account) === true;
        const byQr = connected && paidByQr(line, qris.qrAccounts);
        return (
          <div
            key={line.key}
            className={index > 0 ? 'border-t border-border pt-4' : undefined}
            data-testid={id}
          >
            {methods.length > 1 || !offered ? (
              <div className="mb-3">
                <Segmented
                  label={tm('money.pay.method')}
                  options={methods.map((method) => ({
                    value: method.account,
                    label: method.label,
                  }))}
                  value={account}
                  onChange={(next) => {
                    // Paying all of it in cash: the money the customer hands over is what is
                    // typed next, so the cursor goes there; with no amount yet (a deposit, where
                    // nothing is due) the amount comes first.
                    if (lines.length === 1 && lineKind(next, accounts) === 'cash') {
                      focusSoon((rupiah(line.amount) ?? 0) > 0 ? `${id}.tendered` : `${id}.amount`);
                    }
                    set(line.key, {
                      account: next,
                      // From the deposit, never more than is left of it.
                      ...(next === DEPOSIT_METHOD && deposit !== null
                        ? (rupiah(line.amount) ?? 0) > deposit.left
                          ? { amount: String(deposit.left) }
                          : {}
                        : {}),
                      tendered: '',
                      reference: '',
                      qr: undefined,
                      manual: false,
                    });
                  }}
                  testId={`${id}.methods`}
                />
              </div>
            ) : null}
            {/* Until a method is picked there is nothing to fill in; the footer asks for it. */}
            {unpicked ? null : (
              <div className="grid grid-cols-2 gap-3">
                <AmountField
                  label={tm('money.pay.amount')}
                  digits={line.amount}
                  onChange={(amount) => set(line.key, { amount, amountTyped: true })}
                  testId={`${id}.amount`}
                />
                {!offered ? (
                  <p className="self-end text-small text-danger" data-testid={`${id}.methodGone`}>
                    {tm('money.pay.problem.method')}
                  </p>
                ) : fromDeposit && deposit !== null && entry.problems[line.key] === 'deposit' ? (
                  <p
                    className={`self-end pb-2 text-small ${
                      entry.problems[line.key] === 'deposit' ? 'text-danger' : 'text-text-muted'
                    }`}
                    data-testid={`${id}.depositLeft`}
                  >
                    {tm(
                      entry.problems[line.key] === 'deposit'
                        ? 'money.pay.problem.deposit'
                        : 'money.pay.depositLeft',
                      { amount: formatMoney(deposit.left) },
                    )}
                  </p>
                ) : kind === 'deposit' ? null : kind === 'cash' ? (
                  <AmountField
                    label={tm('money.pay.tendered')}
                    digits={line.tendered}
                    onChange={(typed) => set(line.key, { tendered: typed })}
                    error={
                      entry.problems[line.key] === 'tendered'
                        ? tm('money.pay.problem.tendered')
                        : undefined
                    }
                    testId={`${id}.tendered`}
                  />
                ) : byQr ? (
                  <div className="flex flex-col justify-end gap-1">
                    <Button
                      label={tm('money.qris.show')}
                      icon={QrCode}
                      size="field"
                      disabled={!qrAmountOk(line) || entry.overpaid > 0}
                      onClick={() => qris.show(line.key)}
                      data-testid={`${id}.showQr`}
                    />
                  </div>
                ) : (
                  <TextField
                    label={tm(
                      referenceRequired(kind) ? 'money.pay.approvalCode' : 'money.pay.reference',
                    )}
                    value={line.reference}
                    onChange={(event) => set(line.key, { reference: event.target.value })}
                    autoComplete="off"
                    spellCheck={false}
                    data-testid={`${id}.reference`}
                  />
                )}
              </div>
            )}
            {kind === 'cash' && !unpicked && offered && amount > 0 ? (
              // Under "Uang diterima", the right field, which they fill in.
              <div className="mt-2 flex justify-end">
                <Segmented
                  label={tm('money.pay.tendered')}
                  size="sm"
                  options={cashShortcuts(amount).map((shortcut) => ({
                    value: shortcut.tendered,
                    label: shortcut.label,
                  }))}
                  value={line.tendered}
                  onChange={(typed) => set(line.key, { tendered: typed })}
                  testId={`${id}.handed`}
                />
              </div>
            ) : null}
            <div className="mt-2 flex items-center justify-between gap-3">
              {lines.length > 1 || optional ? (
                <Button
                  edge="start"
                  label={tm('money.pay.remove')}
                  // Named by its method once there is one; never a method not picked yet.
                  aria-label={
                    unpicked
                      ? tm('money.pay.removeUnpicked')
                      : tm('money.pay.removeLabel', { method: labelOf(account) })
                  }
                  variant="dangerText"
                  size="sm"
                  onClick={() => onChange(lines.filter((other) => other.key !== line.key))}
                  data-testid={`${id}.remove`}
                />
              ) : (
                <span />
              )}
              {connected && !byQr && line.manual !== true ? (
                <p className="text-small text-text-muted" data-testid={`${id}.qrMinimum`}>
                  {tm('money.qris.minimum', { amount: formatMoney(QRIS_MIN_AMOUNT) })}
                </p>
              ) : connected && !byQr ? (
                <Button
                  label={tm('money.qris.useQr')}
                  variant="text"
                  size="sm"
                  onClick={() => qris.useQr(line.key)}
                  data-testid={`${id}.useQr`}
                />
              ) : null}
              {/* Handed over exactly: no change to give, so nothing to say. Nor while the payment is short:
                  what is over goes to the rest first. */}
              {!unpicked &&
              (partial || entry.remaining === 0) &&
              kind === 'cash' &&
              line.tendered !== '' &&
              tendered > amount &&
              amount > 0 ? (
                changeLooksWrong(tendered, amount) ? (
                  // Change of a whole note or more is far more often a mistyped zero.
                  <p className="text-body text-warning" data-testid={`${id}.change`}>
                    <span>{tm('money.pay.change')} </span>
                    <span className="tabular font-semibold">{formatMoney(tendered - amount)}</span>
                    <span className="block text-small" data-testid={`${id}.changeBig`}>
                      {tm('money.pay.changeBig')}
                    </span>
                  </p>
                ) : (
                  <p className="text-body text-text" data-testid={`${id}.change`}>
                    <span className="text-text-muted">{tm('money.pay.change')} </span>
                    <span className="tabular font-semibold">{formatMoney(tendered - amount)}</span>
                  </p>
                )
              ) : null}
            </div>
          </div>
        );
      })}
      <div className="flex items-center justify-between gap-3">
        {methods.length > 1 &&
        lines.length < 10 &&
        !anyUnpicked &&
        // Nothing left to pay (a QR took it all): there is nothing to split.
        (entry.paid > 0 || entry.remaining > 0) ? (
          <Button
            edge="start"
            label={tm('money.pay.addMethod')}
            icon={Plus}
            variant="text"
            size="sm"
            onClick={() => {
              // The new line waits for its method too: nothing is guessed for the counter.
              onChange([...lines, newPaymentLine(newKey(), entry.remaining)]);
            }}
            data-testid={`${testId}.add`}
          />
        ) : (
          <span />
        )}
        {/* Too much from a deposit is said on its line, once. */}
        {entry.overpaid > 0 && !overDeposit ? (
          <p className="text-small text-danger" data-testid={`${testId}.overpaid`}>
            {tm('money.pay.overpaid', { amount: formatMoney(entry.overpaid) })}
          </p>
        ) : entry.remaining > 0 ? (
          <p className="text-small font-semibold text-warning" data-testid={`${testId}.remaining`}>
            {tm('money.pay.remaining', { amount: formatMoney(entry.remaining) })}
          </p>
        ) : null}
      </div>
    </div>
  );
}

/** Asks before saving a payment whose change looks wrong (`useChangeCheck`). */
export function ChangeCheckDialog({
  check,
  testId,
}: {
  readonly check: ChangeCheck;
  readonly testId: string;
}): React.JSX.Element | null {
  if (check.asking === null) return null;
  const copy = changeCheckCopy(check.asking);
  return (
    <ConfirmDialog
      open
      title={copy.title}
      message={copy.message}
      confirmLabel={copy.confirm}
      cancelLabel={copy.keep}
      closeLabel={t('core.action.close')}
      onConfirm={check.confirm}
      onCancel={check.cancel}
      testId={`${testId}.changeCheck`}
    />
  );
}
