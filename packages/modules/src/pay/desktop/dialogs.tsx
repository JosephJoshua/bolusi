// The tasks the Gaji page opens on the counter PC, each a dialog over it: giving a kasbon, an
// installment back into Kas, paying the month, salary and rate, the store's commission, commission
// by hand, and cancelling a mistake. The rules and the form state are the phone's (../forms.tsx);
// only the layout differs.
import { formatMoney, formatNumber, t } from '@bolusi/i18n';
import {
  Banner,
  Button,
  ChipGrid,
  ConfirmDialog,
  Segmented,
  Switch,
  TextField,
} from '@bolusi/ui-web';

import { TaskDialog } from '../../screen-kit/desktop/index.js';
import { DayField } from '../../screen-kit/desktop/day-field.js';
import { PickList } from '../../screen-kit/desktop/pick-list.js';
import { AmountField, AmountLine } from '../../money/desktop/parts.js';
import { drawerSourceLabel } from '../../money/kas.js';
import { QtyField } from '../../inventory/desktop/fields.js';

import { MAX_PAY_NOTE } from '../constants.js';
import {
  useAdjustForm,
  useKasbonCutForm,
  useTaxOpeningForm,
  useBonusForm,
  useKasbonForm,
  usePayMonthForm,
  usePayThrForm,
  useRepayForm,
  useStoreCommissionForm,
  useTermsForm,
  useThrTermsForm,
  useUndoForm,
  type HandedOver,
  type PayAccountChoice,
  percentFault,
  percentTyped,
  statementFor,
  usePersonName,
  type PayUndo,
  type StoreRates,
} from '../forms.js';
import { cutAboveSalary } from '../approval-copy.js';
import { tpay } from '../i18n.js';
import type { BpjsSettingRow, KasbonStatement, PayStatement } from '../queries.js';
import { BPJS_PROGRAMMES, type BpjsTerms } from '../bpjs.js';
import { CAPPED_PROGRAMMES, useBpjsForm, WORKER_PROGRAMMES } from '../bpjs-forms.js';
import { usePayRuntime } from '../runtime.js';
import {
  adjustCopy,
  holidayName,
  kasbonPlanText,
  salaryChoices,
  monthText,
  nameWhole,
  howCounted,
  thrFacts,
  undoCopy,
  undoFacts,
  handedTaxLine,
} from '../statement-view.js';
import { THR_HOLIDAYS, type ThrDue, type ThrHoliday, type ThrTerms } from '../thr.js';
import { PTKP_STATUSES, type TaxOpeningAsk } from '../pph21.js';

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
      <legend className="mb-1 question">{label}</legend>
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
  const tooMuch = cutAboveSalary(form.plan?.installment ?? null, form.salary);
  return (
    <PayDialog
      title={
        userId === null || chosen === null
          ? tpay('pay.kasbon.title')
          : tpay('pay.kasbon.titleFor', { name: chosen })
      }
      runner={form.runner}
      dirty={form.dirty}
      onClose={onClose}
      submitLabel={
        form.asks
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
          <legend className="mb-1 question">{tpay('pay.kasbon.person')}</legend>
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
          {form.current < 0
            ? tpay('pay.kasbon.currentOver', { amount: formatMoney(-form.current) })
            : tpay('pay.kasbon.current', { amount: formatMoney(form.current) })}
        </Hint>
      )}
      <div className="flex flex-col gap-1">
        <AmountField
          label={tpay('pay.kasbon.amount')}
          digits={form.digits}
          onChange={form.setDigits}
          testId={`${testId}.amount`}
        />
        {form.asks ? (
          <p className="text-small text-text-muted" data-testid={`${testId}.asks`}>
            {tpay('pay.kasbon.needsOwner')}
          </p>
        ) : null}
      </div>
      <div className="flex flex-col gap-1">
        <AmountField
          label={tpay('pay.kasbon.installment')}
          digits={form.installmentDigits}
          onChange={form.setInstallmentDigits}
          testId={`${testId}.installment`}
        />
        {/* A cut above the salary is not paid off that fast: the warning stands instead. */}
        {tooMuch === null ? (
          <p className="text-small text-text-muted" data-testid={`${testId}.plan`}>
            {kasbonPlanText(form.current, form.plan)}
          </p>
        ) : (
          <div className="mt-1" data-testid={`${testId}.cutAboveSalary`}>
            <Banner tone="warning" message={tooMuch} />
          </div>
        )}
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
  const name = usePersonName()(userId);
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
      {name === '' ? null : (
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
  onPayInstead,
  onClose,
}: TaskProps & {
  readonly statement: PayStatement;
  /** An earlier month this one would close is paid first. */
  readonly onPayInstead: (statement: PayStatement) => void;
  /** Who is paid, named in the title so the wrong person is never paid. */
  readonly name: string;
  readonly at: number;
  readonly onDone: (paid: number) => void;
}): React.JSX.Element {
  const form = usePayMonthForm(statement, at, onDone);
  const { figures } = form;
  const testId = 'pay.desk.payout';
  const how = howCounted(statement, figures);
  const carried = statement.commission.owed - figures.commission;
  const paidFrom = form.accounts.find((account) => account.ref === form.account);
  return (
    <PayDialog
      title={tpay('pay.payout.title', { name })}
      runner={form.runner}
      dirty={form.dirty}
      onClose={onClose}
      submitLabel={tpay('pay.payout.save', { amount: formatMoney(figures.paid) })}
      onSubmit={form.submit}
      submitDisabled={form.missing !== null}
      // The place it leaves from is chosen last, below the fold on a short screen: named here too.
      hint={
        form.missing !== null
          ? tpay(form.missing)
          : paidFrom === undefined
            ? null
            : tpay('pay.payout.paidFrom', {
                account: paidFrom.name ?? drawerSourceLabel(null, false),
              })
      }
      size="md"
      testId={testId}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-heading font-semibold text-text">{monthText(statement.month)}</p>
        {form.part === null ? null : (
          <Button
            label={tpay(form.part.open ? 'pay.payout.whole' : 'pay.payout.part')}
            variant="text"
            size="sm"
            edge="end"
            onClick={() => form.part?.setOpen(!form.part.open)}
            data-testid={`${testId}.part`}
          />
        )}
      </div>
      {form.closes === null ? null : (
        <div data-testid={`${testId}.closes`}>
          <Banner
            tone="warning"
            message={tpay('pay.payout.closes', {
              open: monthText(form.closes.month),
              month: monthText(statement.month),
            })}
            action={
              <Button
                label={tpay('pay.person.payMonth', { month: monthText(form.closes.month) })}
                size="sm"
                onClick={() => onPayInstead(statementFor(statement, form.closes!))}
                data-testid={`${testId}.closes.action`}
              />
            }
          />
        </div>
      )}
      {form.salaries.length === 0 ? null : (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 question">{tpay('pay.payout.salaryChanged')}</legend>
          <Segmented
            options={salaryChoices(statement.month, form.salaries)}
            value={String(form.whole)}
            onChange={(value) => form.setWhole(Number(value))}
            label={tpay('pay.payout.salaryChanged')}
            testId={`${testId}.salaries`}
          />
        </fieldset>
      )}
      {form.part?.open === true ? (
        <div className="flex flex-wrap items-start gap-4">
          <QtyField
            label={tpay('pay.payout.partDays')}
            value={form.part.paid}
            onChange={form.part.setPaid}
            max={form.part.working}
            hint={tpay('pay.payout.partOf', { working: form.part.working })}
            testId={`${testId}.partDays`}
          />
          <div className="min-w-48 flex-1">
            <AmountField
              label={tpay('pay.payout.partSalary')}
              digits={form.part.digits}
              onChange={form.part.setDigits}
              testId={`${testId}.partSalary`}
            />
          </div>
        </div>
      ) : null}
      {/* The kasbon taken this month first: the sum below follows it. */}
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
      {form.noteLabel !== null ? (
        <NoteField
          label={tpay(form.noteLabel)}
          value={form.note}
          onChange={form.setNote}
          testId={`${testId}.note`}
        />
      ) : null}
      <div className="flex flex-col gap-2 rounded-sm bg-surface-alt p-3">
        <AmountLine label={tpay('pay.payout.salary')} value={formatMoney(figures.salary)} />
        <AmountLine
          label={tpay('pay.payout.commission')}
          value={formatMoney(figures.commission)}
          testId={`${testId}.commission`}
        />
        {figures.bonus > 0 ? (
          <AmountLine
            label={tpay('pay.payout.bonus')}
            value={formatMoney(figures.bonus)}
            testId={`${testId}.bonus`}
          />
        ) : null}
        {figures.bpjs > 0 ? (
          <AmountLine
            label={tpay('pay.payout.bpjs')}
            value={formatMoney(-figures.bpjs)}
            testId={`${testId}.bpjs`}
          />
        ) : null}
        {figures.pph21 === 0 && !(statement.taxOn && figures.taxMethod === 'year') ? null : (
          <AmountLine
            label={tpay(
              figures.pph21 < 0
                ? 'pay.payout.pph21Refund'
                : figures.taxMethod === 'year'
                  ? 'pay.payout.pph21Settled'
                  : 'pay.payout.pph21',
            )}
            value={formatMoney(-figures.pph21)}
            testId={`${testId}.pph21`}
          />
        )}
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
      {/* How the sum over them came about, so they stand against it. */}
      <div className="-mt-2 flex flex-col gap-1 empty:hidden">
        {how.bpjs === null ? null : <Hint>{how.bpjs}</Hint>}
        {how.tax === null ? null : <Hint>{how.tax}</Hint>}
        {carried < 0 ? (
          <Hint>{tpay('pay.payout.carry', { amount: formatMoney(-carried) })}</Hint>
        ) : null}
        {statement.commission.pending > 0 ? (
          <Hint>{tpay('pay.payout.pending', { count: statement.commission.pending })}</Hint>
        ) : null}
      </div>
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
  const form = useTermsForm(
    userId,
    statement.terms,
    { on: statement.bpjsOn, terms: statement.bpjsTerms },
    { on: statement.taxOn, ptkp: statement.ptkp },
    onDone,
  );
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
        <legend className="mb-1 question">{tpay('pay.terms.commission')}</legend>
        <Segmented<'store' | 'own'>
          options={[
            {
              value: 'store',
              label:
                statement.storePercent === null
                  ? tpay('pay.terms.followStore')
                  : tpay('pay.terms.followStoreValue', {
                      percent: formatNumber(statement.storePercent),
                    }),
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
          {statement.storePercent === null ? (
            <div className="mt-1" data-testid={`${testId}.ownOff`}>
              <Banner tone="warning" message={tpay('pay.terms.ownOff')} />
            </div>
          ) : null}
        </div>
      ) : null}
      {form.bpjs === null ? null : (
        <div className="flex flex-col gap-5 border-t border-border pt-5">
          <div className="flex flex-col gap-2">
            <span className="text-small font-semibold text-text">{tpay('pay.terms.bpjs')}</span>
            <ChipGrid
              label={tpay('pay.terms.bpjs')}
              options={BPJS_PROGRAMMES.map((programme) => ({
                value: programme,
                label: tpay(`pay.bpjs.short.${programme}`),
              }))}
              isSelected={(programme) => form.bpjs!.programmes.includes(programme)}
              onToggle={(programme) => form.bpjs!.toggle(programme)}
              testId={`${testId}.bpjs`}
              testIdOf={(programme) => `${testId}.bpjs.${programme}`}
            />
          </div>
          {form.bpjs.programmes.length === 0 ? null : (
            <div className="flex flex-col gap-1">
              <AmountField
                label={tpay('pay.terms.bpjsWage')}
                digits={form.bpjs.wageDigits}
                onChange={form.bpjs.setWageDigits}
                testId={`${testId}.bpjsWage`}
              />
              <Hint>{tpay('pay.terms.bpjsWageHint')}</Hint>
            </div>
          )}
        </div>
      )}
      {form.tax === null ? null : (
        <div className="flex flex-col gap-2 border-t border-border pt-5">
          <span className="text-small font-semibold text-text">{tpay('pay.terms.ptkp')}</span>
          <Segmented
            options={PTKP_STATUSES.map((status) => ({ value: status, label: status }))}
            value={form.tax.ptkp}
            onChange={form.tax.setPtkp}
            label={tpay('pay.terms.ptkp')}
            testId={`${testId}.ptkp`}
          />
          <Hint>
            {statement.ptkp === null
              ? `${tpay('pay.terms.ptkpUnset')} ${tpay('pay.terms.ptkpHint')}`
              : tpay('pay.terms.ptkpHint')}
          </Hint>
        </div>
      )}
    </PayDialog>
  );
}

/** A rate typed with up to two decimals ("0,24"), as a percent. */
function RateField({
  label,
  text,
  onChange,
  testId,
}: {
  readonly label: string;
  readonly text: string;
  readonly onChange: (text: string) => void;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <TextField
      label={label}
      labelHidden
      inputMode="decimal"
      selectOnFocus
      inputClassName="tabular text-right"
      suffix="%"
      value={text}
      onChange={(event) => onChange(event.target.value.replace(/[^\d,.]/g, '').slice(0, 5))}
      data-testid={testId}
    />
  );
}

/** BPJS for the whole business: on or off, and each programme's shares and cap, one row each. */
export function BpjsDialog({
  current,
  onDone,
  onClose,
}: TaskProps & {
  readonly current: BpjsSettingRow;
  readonly onDone: () => void;
}): React.JSX.Element {
  const form = useBpjsForm(current, onDone);
  const testId = 'pay.desk.bpjs';
  return (
    <PayDialog
      title={tpay('pay.bpjs.title')}
      runner={form.runner}
      dirty={form.dirty}
      onClose={onClose}
      submitLabel={tpay('pay.bpjs.save')}
      onSubmit={form.submit}
      submitDisabled={form.missing !== null}
      hint={form.missing === null ? null : tpay(form.missing)}
      size="lg"
      testId={testId}
    >
      <Switch
        label={tpay('pay.bpjs.on')}
        caption={tpay('pay.bpjs.onHint')}
        checked={form.on}
        onChange={form.setOn}
        testId={`${testId}.on`}
      />
      {form.on ? (
        <div className="flex flex-col gap-3 border-t border-border pt-5">
          <Hint>{tpay('pay.bpjs.ratesHint')}</Hint>
          <div className="grid grid-cols-[minmax(0,1fr)_96px_96px_168px] gap-3 text-small font-semibold text-text-muted">
            <span>{tpay('pay.bpjs.programmeHeader')}</span>
            <span>{tpay('pay.bpjs.worker')}</span>
            <span>{tpay('pay.bpjs.store')}</span>
            <span>{tpay('pay.bpjs.cap')}</span>
          </div>
          {BPJS_PROGRAMMES.map((programme) => (
            <div
              key={programme}
              className="grid grid-cols-[minmax(0,1fr)_96px_96px_168px] items-center gap-3"
              data-testid={`${testId}.${programme}`}
            >
              <span className="text-body font-semibold text-text">
                {tpay(`pay.bpjs.programme.${programme}`)}
              </span>
              {WORKER_PROGRAMMES.includes(programme) ? (
                <RateField
                  label={tpay('pay.bpjs.worker')}
                  text={form.fields[programme].worker}
                  onChange={(text) => form.set(programme, 'worker', text)}
                  testId={`${testId}.${programme}.worker`}
                />
              ) : (
                <span />
              )}
              <RateField
                label={tpay('pay.bpjs.store')}
                text={form.fields[programme].store}
                onChange={(text) => form.set(programme, 'store', text)}
                testId={`${testId}.${programme}.store`}
              />
              {CAPPED_PROGRAMMES.includes(programme) ? (
                <AmountField
                  label={tpay('pay.bpjs.cap')}
                  digits={form.fields[programme].cap}
                  onChange={(digits) => form.set(programme, 'cap', digits)}
                  labelHidden
                  testId={`${testId}.${programme}.cap`}
                />
              ) : (
                <span />
              )}
            </div>
          ))}
        </div>
      ) : null}
      <div className="border-t border-border pt-5">
        <Switch
          label={tpay('pay.bpjs.taxOn')}
          caption={tpay('pay.bpjs.taxOnHint')}
          checked={form.taxOn}
          onChange={form.setTaxOn}
          testId={`${testId}.taxOn`}
        />
      </div>
    </PayDialog>
  );
}

/** A whole percent, 1 to 100; a comma typed stays, for the form to refuse. */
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
      inputMode="decimal"
      selectOnFocus
      inputClassName="tabular text-right"
      suffix="%"
      value={digits}
      error={percentFault(digits)}
      onChange={(event) => onChange(percentTyped(event.target.value))}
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
      {/* Settings of their own: each a line apart from the one above. */}
      <div className="border-t border-border pt-5">
        <Switch
          label={tpay('pay.storeCommission.installOn')}
          caption={tpay('pay.storeCommission.installHint')}
          checked={form.install.on}
          onChange={form.install.setOn}
          testId={`${testId}.installOn`}
        />
      </div>
      {form.install.on ? (
        <PercentField
          label={tpay('pay.storeCommission.installPercent')}
          digits={form.install.percentDigits}
          onChange={form.install.setPercentDigits}
          testId={`${testId}.installPercent`}
        />
      ) : null}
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
  owed,
  onDone,
  onClose,
}: TaskProps & {
  readonly userId: string;
  readonly name: string;
  /** Their commission not paid yet, which the correction changes. */
  readonly owed: number;
  readonly onDone: () => void;
}): React.JSX.Element {
  const form = useAdjustForm(userId, owed, onDone);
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
      {form.confirming === null ? null : (
        <ConfirmDialog
          open
          {...adjustCopy(form.confirming, name)}
          confirmLabel={tpay('pay.adjust.save')}
          cancelLabel={t('core.action.back')}
          closeLabel={t('core.action.close')}
          onConfirm={form.confirm}
          onCancel={form.keep}
          testId={`${testId}.confirm`}
        />
      )}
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

export function KasbonCutDialog({
  userId,
  name,
  kasbon,
  onDone,
  onClose,
}: TaskProps & {
  readonly userId: string;
  readonly name: string;
  readonly kasbon: KasbonStatement;
  readonly onDone: () => void;
}): React.JSX.Element {
  const form = useKasbonCutForm(userId, kasbon, onDone);
  const testId = 'pay.desk.cut';
  return (
    <PayDialog
      title={tpay('pay.kasbon.cutTitle')}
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
      <div className="flex flex-col gap-2">
        <AmountLine label={tpay('pay.kasbon.left')} value={formatMoney(kasbon.balance)} />
        <AmountLine label={tpay('pay.kasbon.cutNow')} value={formatMoney(kasbon.installment)} />
      </div>
      <AmountField
        label={tpay('pay.kasbon.cutNew')}
        digits={form.digits}
        onChange={form.setDigits}
        testId={`${testId}.amount`}
      />
      <p className="text-small text-text-muted" data-testid={`${testId}.plan`}>
        {kasbonPlanText(null, form.plan)}
      </p>
    </PayDialog>
  );
}

export function TaxOpeningDialog({
  userId,
  name,
  ask,
  bpjs,
  onDone,
  onClose,
}: TaskProps & {
  readonly userId: string;
  readonly name: string;
  readonly ask: TaxOpeningAsk;
  readonly bpjs: BpjsTerms | null;
  readonly onDone: () => void;
}): React.JSX.Element {
  const form = useTaxOpeningForm(userId, ask, bpjs, onDone);
  const testId = 'pay.desk.taxOpening';
  return (
    <PayDialog
      title={tpay('pay.taxOpening.title')}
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
      <p className="text-body text-text-muted">{tpay('pay.taxOpening.hint', { year: ask.year })}</p>
      <QtyField
        label={tpay('pay.taxOpening.months')}
        value={form.months}
        onChange={form.setMonths}
        min={1}
        max={ask.months}
        testId={`${testId}.months`}
      />
      <AmountField
        label={tpay('pay.taxOpening.gross')}
        digits={form.grossDigits}
        onChange={form.setGross}
        testId={`${testId}.gross`}
      />
      <AmountField
        label={tpay('pay.taxOpening.held')}
        digits={form.heldDigits}
        onChange={form.setHeld}
        testId={`${testId}.held`}
      />
      {form.pension === null ? null : (
        <AmountField
          label={tpay('pay.taxOpening.pension')}
          digits={form.pension.digits}
          onChange={form.pension.set}
          testId={`${testId}.pension`}
        />
      )}
    </PayDialog>
  );
}

// ── THR and bonus ─────────────────────────────────────────────────────────────────────────────

export function ThrTermsDialog({
  userId,
  name,
  terms,
  now,
  onDone,
  onClose,
}: TaskProps & {
  readonly userId: string;
  readonly name: string;
  readonly terms: ThrTerms | null;
  readonly now: number;
  readonly onDone: () => void;
}): React.JSX.Element {
  const form = useThrTermsForm(userId, terms, onDone);
  const testId = 'pay.desk.thrTerms';
  return (
    <PayDialog
      title={tpay('pay.thr.formTitle', { name })}
      runner={form.runner}
      dirty={form.dirty}
      onClose={onClose}
      submitLabel={tpay('pay.thr.save')}
      onSubmit={form.submit}
      submitDisabled={form.missing !== null}
      hint={form.missing === null ? null : tpay(form.missing)}
      testId={testId}
    >
      <fieldset className="flex flex-col gap-2" data-testid={`${testId}.holiday`}>
        <legend className="mb-1 question">{tpay('pay.thr.forHoliday')}</legend>
        <Segmented<ThrHoliday>
          options={THR_HOLIDAYS.map((holiday) => ({ value: holiday, label: holidayName(holiday) }))}
          value={form.holiday}
          onChange={form.setHoliday}
          label={tpay('pay.thr.forHoliday')}
          testId={`${testId}.holiday.choice`}
        />
      </fieldset>
      <DayField
        label={tpay('pay.thr.startDay')}
        value={form.startAt}
        onChange={form.setStartAt}
        now={now}
        max={now}
        years
        hint={tpay('pay.thr.formHint')}
        testId={`${testId}.startDay`}
      />
    </PayDialog>
  );
}

/** How PPh 21 counts money handed over now: with the next pay, or held back from it here. */
function HandedTaxNote({
  statement,
  handed,
  testId,
}: {
  readonly statement: PayStatement;
  readonly handed: HandedOver;
  readonly testId: string;
}): React.JSX.Element | null {
  if (!statement.taxOn) return null;
  if (statement.taxNow === null) return <Hint>{tpay('pay.thr.taxHint')}</Hint>;
  const line = handedTaxLine(handed);
  if (line === null) return <Hint>{tpay('pay.thr.taxDone')}</Hint>;
  return (
    <div className="flex flex-col gap-2 rounded-sm bg-surface-alt p-3">
      <AmountLine label={line.label} value={line.amount} testId={`${testId}.pph21`} />
      <AmountLine
        strong
        label={tpay('pay.thr.received')}
        value={formatMoney(handed.paid)}
        testId={`${testId}.paid`}
      />
      <p className="text-small text-text-muted">{tpay('pay.thr.taxNow')}</p>
    </div>
  );
}

export function PayThrDialog({
  statement,
  name,
  due,
  onDone,
  onClose,
}: TaskProps & {
  readonly statement: PayStatement;
  readonly name: string;
  readonly due: ThrDue;
  readonly onDone: () => void;
}): React.JSX.Element {
  const form = usePayThrForm(statement, due, onDone);
  const facts = thrFacts(due);
  const testId = 'pay.desk.payThr';
  return (
    <PayDialog
      title={tpay('pay.thr.payTitle', { name })}
      runner={form.runner}
      dirty={form.dirty}
      onClose={onClose}
      submitLabel={tpay('pay.payout.save', { amount: formatMoney(form.handed.paid) })}
      onSubmit={form.submit}
      submitDisabled={form.missing !== null}
      hint={form.missing === null ? null : tpay(form.missing)}
      testId={testId}
    >
      <div className="flex flex-col gap-2 rounded-sm bg-surface-alt p-3">
        <AmountLine label={tpay('pay.thr.forHoliday')} value={facts.holiday} />
        <AmountLine label={tpay('pay.thr.byRule')} value={facts.amount} testId={`${testId}.rule`} />
        <p className="text-small text-text-muted">{facts.basis}</p>
      </div>
      <div className="flex flex-col gap-1">
        <AmountField
          label={tpay('pay.thr.payAmount')}
          digits={form.digits}
          onChange={form.setDigits}
          testId={`${testId}.amount`}
        />
        <HandedTaxNote statement={statement} handed={form.handed} testId={testId} />
      </div>
      {form.changed ? (
        <NoteField
          label={tpay('pay.thr.note')}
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

export function BonusDialog({
  statement,
  name,
  onDone,
  onClose,
}: TaskProps & {
  readonly statement: PayStatement;
  readonly name: string;
  readonly onDone: (when: 'now' | 'pay') => void;
}): React.JSX.Element {
  const form = useBonusForm(statement, onDone);
  const testId = 'pay.desk.bonus';
  return (
    <PayDialog
      title={tpay('pay.bonus.title', { name })}
      runner={form.runner}
      dirty={form.dirty}
      onClose={onClose}
      submitLabel={
        form.amount === null || form.amount === 0
          ? tpay('pay.bonus.saveEmpty')
          : tpay(form.when === 'now' ? 'pay.payout.save' : 'pay.bonus.saveLater', {
              amount: formatMoney(form.handed.paid),
            })
      }
      onSubmit={form.submit}
      submitDisabled={form.missing !== null}
      hint={form.missing === null ? null : tpay(form.missing)}
      testId={testId}
    >
      <AmountField
        label={tpay('pay.bonus.amount')}
        digits={form.digits}
        onChange={form.setDigits}
        testId={`${testId}.amount`}
      />
      <NoteField
        label={tpay('pay.bonus.reason')}
        value={form.reason}
        onChange={form.setReason}
        testId={`${testId}.reason`}
      />
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 question">{tpay('pay.bonus.when')}</legend>
        <Segmented<'now' | 'pay'>
          options={[
            { value: 'now', label: tpay('pay.bonus.now') },
            { value: 'pay', label: tpay('pay.bonus.withPay') },
          ]}
          value={form.when}
          onChange={form.setWhen}
          label={tpay('pay.bonus.when')}
          testId={`${testId}.when`}
        />
        {form.when === 'now' ? (
          <HandedTaxNote statement={statement} handed={form.handed} testId={testId} />
        ) : null}
      </fieldset>
      {form.when === 'now' ? (
        <AccountChoice
          label={tpay('pay.payout.from')}
          accounts={form.accounts}
          value={form.account}
          onChange={form.setAccount}
          testId={`${testId}.accounts`}
        />
      ) : null}
    </PayDialog>
  );
}

// ── cancelling a mistake ───────────────────────────────────────────────────────────────────────

export function UndoDialog({
  undo,
  name,
  onDone,
  onClose,
}: TaskProps & {
  readonly undo: PayUndo;
  /** Whose record it is. */
  readonly name: string;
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
      <div className="flex flex-col gap-2 rounded-sm bg-surface-alt p-3">
        {undoFacts(undo, name).map((fact) => (
          <AmountLine
            key={fact.key}
            label={fact.label}
            value={fact.value}
            testId={`${testId}.${fact.key}`}
          />
        ))}
      </div>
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
