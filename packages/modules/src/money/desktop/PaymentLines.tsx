/**
 * PaymentLines — taking a payment at the counter PC: the phone's step (money/screens) in the
 * desktop's denser form, over the same `paymentEntry` arithmetic. Each line is its method
 * (`MethodPicker`), then its amount beside what that method needs (cash handed over, an EDC's approval code).
 */
import { formatMoney, t } from '@bolusi/i18n';
import { Button, ConfirmDialog, TextField } from '@bolusi/ui-web';
import { Plus } from 'lucide-react';
import { useState, type ReactNode } from 'react';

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
import { focusSoon } from '../../screen-kit/desktop/index.js';

import { MethodPicker } from './MethodPicker.js';
import { AmountField } from './parts.js';

export interface PaymentLinesProps {
  readonly lines: readonly PaymentLine[];
  readonly entry: PaymentEntry;
  readonly accounts: readonly PaymentAccountRow[];
  readonly onChange: (lines: readonly PaymentLine[]) => void;
  readonly newKey: () => string;
  /** The customer's deposit, offered as "Titipan" while something is left; absent elsewhere. */
  readonly deposit?: PaymentDeposit | null | undefined;
  /** Cash can be taken; false at a store that has closed. */
  readonly cash?: boolean | undefined;
  /** Paying less than what is due is fine here (a debt paid in part), so its change is final. */
  readonly partial?: boolean | undefined;
  /** Nothing has to be paid here at all, so the last line can be taken back too. */
  readonly optional?: boolean | undefined;
  /** At the end of the first question's line, such as the key that leads here. */
  readonly aside?: ReactNode;
  readonly testId?: string | undefined;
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
  aside,
  testId = 'money.desk.payment',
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
    <div className="flex flex-col gap-4" data-testid={testId}>
      {lines.map((line, index) => {
        const id = `${testId}.line${String(index)}`;
        const account = pickedAccount(line.account, accounts);
        // Nothing picked yet, or a method switched off since it was: no chip is on, and it asks.
        const unpicked = stillToPick(account, accounts);
        const choices = methodChoices(account, accounts, deposit, cash);
        const offered = unpicked || methodOffered(account, accounts, deposit);
        const fromDeposit = account === DEPOSIT_METHOD;
        const kind = lineKind(account, accounts);
        const amount = Number(line.amount === '' ? 0 : line.amount);
        const tendered = Number(line.tendered === '' ? 0 : line.tendered);
        const pick = (next: string): void => {
          // Paying all of it in cash: the money the customer hands over is what is typed next, so
          // the cursor goes there; with no amount yet (a deposit, where nothing is due) the amount
          // comes first.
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
          });
        };
        return (
          <div
            key={line.key}
            className={index > 0 ? 'border-t border-border pt-4' : undefined}
            data-testid={id}
          >
            {methods.length > 1 || !offered ? (
              <div className="mb-3">
                <MethodPicker
                  choices={choices}
                  onPick={pick}
                  rest={index > 0}
                  aside={index === 0 ? aside : undefined}
                  testId={id}
                />
              </div>
            ) : null}
            {/* Until a method is picked there is nothing to fill in; the footer asks for it. */}
            {unpicked ? null : (
              <div
                className={`grid grid-cols-2 gap-3 ${kind === 'cash' || kind === 'deposit' ? '' : 'items-end'}`}
              >
                {unsaid ? (
                  // Said, not asked: one box is left, for the money the customer hands over.
                  <div>
                    <p className="text-small font-semibold text-text">{tm('money.pay.amount')}</p>
                    <p className="tabular mt-1 text-body font-semibold text-text">
                      {formatMoney(amount)}
                    </p>
                    <Button
                      edge="start"
                      label={tm('money.pay.amountChange')}
                      variant="text"
                      size="sm"
                      onClick={() => {
                        setAmountShown(true);
                        focusSoon(`${id}.amount`);
                      }}
                      data-testid={`${id}.amountChange`}
                    />
                  </div>
                ) : (
                  <AmountField
                    label={tm(partial ? 'money.pay.amountPart' : 'money.pay.amount')}
                    digits={line.amount}
                    onChange={(amount) => set(line.key, { amount, amountTyped: true })}
                    testId={`${id}.amount`}
                  />
                )}
                {!offered ? (
                  <p className="self-end text-small text-danger" data-testid={`${id}.methodGone`}>
                    {tm('money.pay.problem.method')}
                  </p>
                ) : fromDeposit && deposit !== null ? (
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
              // Under "Uang diterima", which they fill in.
              <div
                role="group"
                aria-label={tm('money.pay.tendered')}
                className="mt-2 flex flex-wrap justify-end gap-2"
                data-testid={`${id}.handed`}
              >
                {cashShortcuts(amount).map((shortcut) => (
                  <Button
                    key={shortcut.tendered}
                    size="sm"
                    label={shortcut.label}
                    aria-pressed={line.tendered === shortcut.tendered}
                    onClick={() => set(line.key, { tendered: shortcut.tendered })}
                  />
                ))}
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
        // Nothing left to pay: there is nothing to split.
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
