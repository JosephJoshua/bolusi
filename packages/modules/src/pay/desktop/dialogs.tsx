// The tasks the Gaji page opens on the counter PC, each a dialog over it: giving a kasbon, an
// installment back into Kas, paying the month, salary and rate, the store's commission, commission
// by hand, and cancelling a mistake. The rules and the form state are the phone's (../forms.tsx);
// only the layout differs.
import { formatMoney } from '@bolusi/i18n';
import { Banner, Segmented, Switch, TextField } from '@bolusi/ui-web';

import { TaskDialog } from '../../screen-kit/desktop/index.js';
import { PickList } from '../../screen-kit/desktop/pick-list.js';
import { AmountField, AmountLine } from '../../money/desktop/parts.js';
import { drawerSourceLabel } from '../../money/kas.js';

import { MAX_PAY_NOTE } from '../constants.js';
import {
  useAdjustForm,
  useKasbonForm,
  usePayMonthForm,
  useRepayForm,
  useStoreCommissionForm,
  useTermsForm,
  useUndoForm,
  type PayAccountChoice,
  type PayUndo,
  type StoreRates,
} from '../forms.js';
import { tpay } from '../i18n.js';
import type { PayStatement } from '../queries.js';
import { usePayRuntime } from '../runtime.js';
import { monthText, nameWhole, undoCopy } from '../statement-view.js';

interface TaskProps {
  readonly onClose: () => void;
}

/** One pay task in the frame every desktop task shares, asking before something typed is lost. */
function PayDialog(
  props: Omit<React.ComponentProps<typeof TaskDialog>, 'discard'>,
): React.JSX.Element {
  return (
    <TaskDialog
      {...props}
      discard={{
        title: tpay('pay.discard.title'),
        message: tpay('pay.discard.message'),
        confirm: tpay('pay.discard.confirm'),
        keep: tpay('pay.discard.keep'),
      }}
    />
  );
}

function NoteField({
  label,
  value,
  onChange,
  testId,
}: {
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <TextField
      label={label}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      maxLength={MAX_PAY_NOTE}
      autoComplete="off"
      data-testid={testId}
    />
  );
}

/** Where the money comes from or goes: the drawer, or a transfer account. */
function AccountChoice({
  label,
  accounts,
  value,
  onChange,
  testId,
}: {
  readonly label: string;
  readonly accounts: readonly PayAccountChoice[];
  readonly value: string;
  readonly onChange: (ref: string) => void;
  readonly testId: string;
}): React.JSX.Element | null {
  const only = accounts.length === 1 ? accounts[0]! : null;
  // Nothing to choose: the one place the money moves is a fact, not a control.
  if (only !== null) {
    return (
      <AmountLine
        label={label}
        value={only.name ?? drawerSourceLabel(null, false)}
        testId={testId}
      />
    );
  }
  if (accounts.length === 0) return null;
  return (
    // A few answers side by side (the drawer, a bank or two), standing as rows only when they do
    // not fit, as on Kas.
    <fieldset className="flex flex-col gap-2" data-testid={testId}>
      <legend className="mb-1 text-small font-semibold text-text">{label}</legend>
      <Segmented
        options={accounts.map((account) => ({
          value: account.ref,
          label: account.name ?? drawerSourceLabel(null, false),
        }))}
        value={value}
        onChange={onChange}
        label={label}
        testId={`${testId}.choice`}
      />
    </fieldset>
  );
}

function Hint({ children }: { readonly children: string }): React.JSX.Element {
  return <p className="text-small text-text-muted">{children}</p>;
}

// ── kasbon ─────────────────────────────────────────────────────────────────────────────────────

export function KasbonDialog({
  userId,
  onDone,
  onClose,
}: TaskProps & {
  /** The person it is for; null picks one in the dialog. */
  readonly userId: string | null;
  readonly onDone: (
    outcome: 'given' | 'asked',
    given: { readonly userId: string; readonly amount: number },
  ) => void;
}): React.JSX.Element {
  const form = useKasbonForm(userId, onDone);
  const runtime = usePayRuntime();
  const chosen = form.userId === null ? null : runtime.nameOf(form.userId);
  const testId = 'pay.desk.kasbon';
  return (
    <PayDialog
      title={tpay('pay.kasbon.title')}
      runner={form.runner}
      dirty={form.dirty}
      onClose={onClose}
      submitLabel={
        form.overLimit
          ? tpay('pay.kasbon.ask')
          : form.amount === null || form.amount === 0
            ? tpay('pay.kasbon.saveEmpty')
            : tpay('pay.kasbon.save', { amount: formatMoney(form.amount) })
      }
      onSubmit={form.submit}
      submitDisabled={form.missing !== null}
      hint={form.missing === null ? null : tpay(form.missing)}
      testId={testId}
    >
      {userId === null ? (
        <fieldset className="flex flex-col gap-2" data-testid={`${testId}.people`}>
          <legend className="mb-1 text-small font-semibold text-text">
            {tpay('pay.kasbon.person')}
          </legend>
          <PickList
            options={form.people.map((person) => ({ id: person.id, title: person.name }))}
            value={form.userId}
            onChange={form.setUserId}
            label={tpay('pay.kasbon.person')}
            searchHint={tpay('pay.kasbon.personSearch')}
            testId={`${testId}.person`}
          />
        </fieldset>
      ) : null}
      {form.current === null || form.current === 0 || chosen === null ? null : (
        <Hint>
          {tpay('pay.kasbon.current', { name: chosen, amount: formatMoney(form.current) })}
        </Hint>
      )}
      <div className="flex flex-col gap-1">
        <AmountField
          label={tpay('pay.kasbon.amount')}
          digits={form.digits}
          onChange={form.setDigits}
          testId={`${testId}.amount`}
        />
        {form.limit === null ? null : form.overLimit ? (
          <div className="mt-1" data-testid={`${testId}.limit`}>
            <Banner
              tone="warning"
              message={tpay('pay.kasbon.overLimit', { limit: formatMoney(form.limit) })}
            />
          </div>
        ) : (
          <p className="text-small text-text-muted" data-testid={`${testId}.limit`}>
            {tpay('pay.kasbon.limit', { limit: formatMoney(form.limit) })}
          </p>
        )}
      </div>
      <div className="flex flex-col gap-1">
        <AmountField
          label={tpay('pay.kasbon.installment')}
          digits={form.installmentDigits}
          onChange={form.setInstallmentDigits}
          testId={`${testId}.installment`}
        />
        <Hint>
          {form.months === null
            ? tpay('pay.kasbon.installmentHintEmpty')
            : tpay('pay.kasbon.installmentHint', { months: form.months })}
        </Hint>
      </div>
      <AccountChoice
        label={tpay('pay.kasbon.from')}
        accounts={form.accounts}
        value={form.account}
        onChange={form.setAccount}
        testId={`${testId}.accounts`}
      />
      <NoteField
        label={tpay('pay.kasbon.reason')}
        value={form.reason}
        onChange={form.setReason}
        testId={`${testId}.reason`}
      />
    </PayDialog>
  );
}

// ── an installment back into Kas ───────────────────────────────────────────────────────────────

export function RepayDialog({
  userId,
  balance,
  onDone,
  onClose,
}: TaskProps & {
  readonly userId: string;
  readonly balance: number;
  readonly onDone: (amount: number) => void;
}): React.JSX.Element {
  const form = useRepayForm(userId, balance, onDone);
  const name = usePayRuntime().nameOf(userId) ?? null;
  const testId = 'pay.desk.repay';
  return (
    <PayDialog
      title={tpay('pay.repay.title')}
      runner={form.runner}
      dirty={form.dirty}
      onClose={onClose}
      submitLabel={
        form.amount === null || form.amount === 0
          ? tpay('pay.repay.saveEmpty')
          : tpay('pay.repay.save', { amount: formatMoney(form.amount) })
      }
      onSubmit={form.submit}
      submitDisabled={form.missing !== null}
      hint={form.missing === null ? null : tpay(form.missing)}
      testId={testId}
    >
      {name === null ? null : (
        <AmountLine
          label={tpay('pay.kasbon.person')}
          value={nameWhole(name)}
          testId={`${testId}.person`}
        />
      )}
      <AmountLine label={tpay('pay.repay.owed')} value={formatMoney(balance)} />
      <AmountField
        label={tpay('pay.repay.amount')}
        digits={form.digits}
        onChange={form.setDigits}
        testId={`${testId}.amount`}
      />
      <AccountChoice
        label={tpay('pay.repay.into')}
        accounts={form.accounts}
        value={form.account}
        onChange={form.setAccount}
        testId={`${testId}.accounts`}
      />
      <NoteField
        label={tpay('pay.repay.note')}
        value={form.note}
        onChange={form.setNote}
        testId={`${testId}.note`}
      />
    </PayDialog>
  );
}

// ── paying the month ───────────────────────────────────────────────────────────────────────────

export function PayMonthDialog({
  statement,
  name,
  at,
  onDone,
  onClose,
}: TaskProps & {
  readonly statement: PayStatement;
  /** Who is paid, named in the title so the wrong person is never paid. */
  readonly name: string;
  readonly at: number;
  readonly onDone: (paid: number) => void;
}): React.JSX.Element {
  const form = usePayMonthForm(statement, at, onDone);
  const { figures } = form;
  const testId = 'pay.desk.payout';
  const carried = statement.commission.owed - figures.commission;
  return (
    <PayDialog
      title={tpay('pay.payout.title', { name })}
      description={monthText(statement.month)}
      runner={form.runner}
      dirty={form.dirty}
      onClose={onClose}
      submitLabel={tpay('pay.payout.save', { amount: formatMoney(figures.paid) })}
      onSubmit={form.submit}
      submitDisabled={form.missing !== null}
      hint={form.missing === null ? null : tpay(form.missing)}
      size="md"
      testId={testId}
    >
      <div className="flex flex-col gap-2 rounded-sm bg-surface-alt p-3">
        <AmountLine label={tpay('pay.payout.salary')} value={formatMoney(figures.salary)} />
        <AmountLine
          label={tpay('pay.payout.commission')}
          value={formatMoney(figures.commission)}
          testId={`${testId}.commission`}
        />
        {form.kasbon.balance > 0 ? (
          <AmountLine
            label={tpay('pay.payout.deduction')}
            value={formatMoney(-figures.deduction)}
            testId={`${testId}.deduction`}
          />
        ) : null}
        <div className="mt-1 border-t border-border pt-3">
          <AmountLine
            label={tpay('pay.payout.total')}
            value={formatMoney(figures.paid)}
            strong
            testId={`${testId}.paid`}
          />
        </div>
      </div>
      {carried < 0 ? (
        <Hint>{tpay('pay.payout.carry', { amount: formatMoney(-carried) })}</Hint>
      ) : null}
      {statement.commission.pending > 0 ? (
        <Hint>{tpay('pay.payout.pending', { count: statement.commission.pending })}</Hint>
      ) : null}
      {form.kasbon.balance > 0 ? (
        <div className="flex flex-col gap-1">
          <AmountField
            label={tpay('pay.payout.deductionField')}
            digits={form.deductionDigits}
            onChange={form.setDeductionDigits}
            testId={`${testId}.deductionField`}
          />
          <Hint>
            {tpay('pay.payout.deductionHint', {
              balance: formatMoney(form.kasbon.balance),
              usual: formatMoney(form.usual.deduction),
            })}
          </Hint>
        </div>
      ) : null}
      {form.changed ? (
        <NoteField
          label={tpay('pay.payout.note')}
          value={form.note}
          onChange={form.setNote}
          testId={`${testId}.note`}
        />
      ) : null}
      <AccountChoice
        label={tpay('pay.payout.from')}
        accounts={form.accounts}
        value={form.account}
        onChange={form.setAccount}
        testId={`${testId}.accounts`}
      />
    </PayDialog>
  );
}

// ── salary and rate ────────────────────────────────────────────────────────────────────────────

export function TermsDialog({
  userId,
  name,
  statement,
  onDone,
  onClose,
}: TaskProps & {
  readonly userId: string;
  readonly name: string;
  readonly statement: PayStatement;
  readonly onDone: () => void;
}): React.JSX.Element {
  const form = useTermsForm(userId, statement.terms, onDone);
  const testId = 'pay.desk.terms';
  return (
    <PayDialog
      title={tpay('pay.terms.title')}
      description={name}
      runner={form.runner}
      dirty={form.dirty}
      onClose={onClose}
      submitLabel={tpay('pay.terms.save')}
      onSubmit={form.submit}
      submitDisabled={form.missing !== null}
      hint={form.missing === null ? null : tpay(form.missing)}
      testId={testId}
    >
      <div className="flex flex-col gap-1">
        <AmountField
          label={tpay('pay.terms.salary')}
          digits={form.salaryDigits}
          onChange={form.setSalaryDigits}
          testId={`${testId}.salary`}
        />
        <Hint>{tpay('pay.terms.salaryHint')}</Hint>
      </div>
      <fieldset className="flex flex-col gap-2" data-testid={`${testId}.mode`}>
        <legend className="mb-1 text-small font-semibold text-text">
          {tpay('pay.terms.commission')}
        </legend>
        <Segmented<'store' | 'own'>
          options={[
            {
              value: 'store',
              label:
                statement.storePercent === null
                  ? tpay('pay.terms.followStore')
                  : tpay('pay.terms.followStoreValue', { percent: statement.storePercent }),
            },
            { value: 'own', label: tpay('pay.terms.own') },
          ]}
          value={form.own ? 'own' : 'store'}
          onChange={(value) => form.setOwn(value === 'own')}
          label={tpay('pay.terms.commission')}
          testId={`${testId}.mode.choice`}
        />
      </fieldset>
      {form.own ? (
        <div className="flex flex-col gap-1">
          <PercentField
            label={tpay('pay.terms.percent')}
            digits={form.percentDigits}
            onChange={form.setPercentDigits}
            testId={`${testId}.percent`}
          />
          <Hint>{tpay('pay.terms.ownHint')}</Hint>
        </div>
      ) : null}
    </PayDialog>
  );
}

function PercentField({
  label,
  digits,
  onChange,
  testId,
}: {
  readonly label: string;
  readonly digits: string;
  readonly onChange: (digits: string) => void;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <TextField
      label={label}
      inputMode="numeric"
      selectOnFocus
      inputClassName="tabular text-right"
      suffix="%"
      value={digits}
      onChange={(event) => {
        const typed = event.target.value.replace(/\D/g, '').slice(0, 3);
        onChange(typed);
      }}
      data-testid={testId}
    />
  );
}

export function StoreCommissionDialog({
  current,
  onDone,
  onClose,
}: TaskProps & {
  readonly current: StoreRates;
  readonly onDone: () => void;
}): React.JSX.Element {
  const form = useStoreCommissionForm(current, onDone);
  const testId = 'pay.desk.storeCommission';
  return (
    <PayDialog
      title={tpay('pay.storeCommission.title')}
      runner={form.runner}
      dirty={form.dirty}
      onClose={onClose}
      submitLabel={tpay('pay.storeCommission.save')}
      onSubmit={form.submit}
      submitDisabled={form.missing !== null}
      hint={form.missing === null ? null : tpay(form.missing)}
      testId={testId}
    >
      <Switch
        label={tpay('pay.storeCommission.on')}
        caption={tpay('pay.storeCommission.hint')}
        checked={form.servisan.on}
        onChange={form.servisan.setOn}
        testId={`${testId}.on`}
      />
      {form.servisan.on ? (
        <PercentField
          label={tpay('pay.storeCommission.percent')}
          digits={form.servisan.percentDigits}
          onChange={form.servisan.setPercentDigits}
          testId={`${testId}.percent`}
        />
      ) : null}
      {/* A setting of its own: a line apart from the servisan one above. */}
      <div className="border-t border-border pt-5">
        <Switch
          label={tpay('pay.storeCommission.salesOn')}
          caption={tpay('pay.storeCommission.salesHint')}
          checked={form.sales.on}
          onChange={form.sales.setOn}
          testId={`${testId}.salesOn`}
        />
      </div>
      {form.sales.on ? (
        <PercentField
          label={tpay('pay.storeCommission.percent')}
          digits={form.sales.percentDigits}
          onChange={form.sales.setPercentDigits}
          testId={`${testId}.salesPercent`}
        />
      ) : null}
    </PayDialog>
  );
}

// ── commission by hand ─────────────────────────────────────────────────────────────────────────

export function AdjustDialog({
  userId,
  name,
  onDone,
  onClose,
}: TaskProps & {
  readonly userId: string;
  readonly name: string;
  readonly onDone: () => void;
}): React.JSX.Element {
  const form = useAdjustForm(userId, onDone);
  const testId = 'pay.desk.adjust';
  return (
    <PayDialog
      title={tpay('pay.adjust.title')}
      description={name}
      runner={form.runner}
      dirty={form.dirty}
      onClose={onClose}
      submitLabel={tpay('pay.adjust.save')}
      onSubmit={form.submit}
      submitDisabled={form.missing !== null}
      hint={form.missing === null ? null : tpay(form.missing)}
      testId={testId}
    >
      <Segmented<'add' | 'deduct'>
        options={[
          { value: 'deduct', label: tpay('pay.adjust.deduct') },
          { value: 'add', label: tpay('pay.adjust.add') },
        ]}
        value={form.direction}
        onChange={form.setDirection}
        label={tpay('pay.adjust.title')}
        testId={`${testId}.direction`}
      />
      <AmountField
        label={tpay('pay.adjust.amount')}
        digits={form.digits}
        onChange={form.setDigits}
        testId={`${testId}.amount`}
      />
      <NoteField
        label={tpay('pay.adjust.reason')}
        value={form.reason}
        onChange={form.setReason}
        testId={`${testId}.reason`}
      />
    </PayDialog>
  );
}

// ── cancelling a mistake ───────────────────────────────────────────────────────────────────────

export function UndoDialog({
  undo,
  onDone,
  onClose,
}: TaskProps & {
  readonly undo: PayUndo;
  readonly onDone: () => void;
}): React.JSX.Element {
  const form = useUndoForm(undo, onDone);
  const copy = undoCopy(undo);
  const testId = 'pay.desk.undo';
  return (
    <PayDialog
      title={copy.title}
      description={copy.message}
      runner={form.runner}
      dirty={form.dirty}
      onClose={onClose}
      submitLabel={copy.confirm}
      destructive
      onSubmit={form.submit}
      submitDisabled={form.missing !== null}
      hint={form.missing === null ? null : tpay(form.missing)}
      testId={testId}
    >
      <NoteField
        label={tpay('pay.undo.reason')}
        value={form.reason}
        onChange={form.setReason}
        testId={`${testId}.reason`}
      />
    </PayDialog>
  );
}

/** What the page says once a kasbon is given or asked of an owner: for whom and how much. */
export function kasbonDone(outcome: 'given' | 'asked', amount: number, name: string): string {
  return tpay(outcome === 'asked' ? 'pay.kasbon.askedFor' : 'pay.kasbon.doneFor', {
    amount: formatMoney(amount),
    name: nameWhole(name),
  });
}
