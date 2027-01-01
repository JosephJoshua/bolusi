/**
 * The pay tasks, each a full-screen step: giving a kasbon (or asking an owner for one above the
 * limit), taking an installment back into Kas, paying the month, setting someone's salary and
 * rate, the store's commission, changing commission by hand, and cancelling a mistake.
 */
import { formatMoney, formatNumber, t } from '@bolusi/i18n';
import {
  Banner,
  CheckGrid,
  color,
  ConfirmSheet,
  radius,
  SegmentedControl,
  space,
  SwitchRow,
  Text,
  TextButton,
  TextInput,
  type,
} from '@bolusi/ui';
import { useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { AmountField, Line } from '../../money/screens/KasSteps.js';
import { drawerSourceLabel } from '../../money/kas.js';
import { type DiscardGuard } from '../../screen-kit/index.js';
import { DayField } from '../../screen-kit/screens/day-field.js';
import { useDiscardConfirm } from '../../screen-kit/screens/discard.js';
import { PickField, PickStep } from '../../screen-kit/screens/pick.js';
import { QuantityStepper } from '../../screen-kit/screens/quantity-stepper.js';
import { FlowScreen, type ScreenChrome } from '../../screen-kit/screens/views.js';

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
import { tpay } from '../i18n.js';
import type { BpjsSettingRow, KasbonStatement, PayStatement, PayTerms } from '../queries.js';
import { BPJS_PROGRAMMES, type BpjsTerms } from '../bpjs.js';
import { PTKP_STATUSES, type PtkpStatus, type TaxOpeningAsk } from '../pph21.js';
import { AskedPart } from '../../screen-kit/screens/asked-part.js';
import { CAPPED_PROGRAMMES, useBpjsForm, WORKER_PROGRAMMES } from '../bpjs-forms.js';

interface StepProps {
  readonly chrome: ScreenChrome;
  readonly onCancel: () => void;
  /** Hardware back asks through this while something typed would be lost. */
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
  readonly testID?: string | undefined;
}

/** Leaving a step with something typed asks first, from the header back and hardware back alike. */
function useStepLeave(
  dirty: boolean,
  { onCancel, onRegisterDiscardGuard }: StepProps,
  testID: string,
): { readonly onBack: () => void; readonly overlay: ReactNode } {
  const discard = useDiscardConfirm({
    dirty,
    copy: {
      title: tpay('pay.discard.title'),
      message: tpay('pay.discard.message'),
      confirm: tpay('pay.discard.confirm'),
      keep: tpay('pay.discard.keep'),
    },
    onRegisterDiscardGuard,
    testID,
  });
  return { onBack: () => discard.requestLeave(onCancel), overlay: discard.overlay };
}

/** The drawer or a bank account, as chips; one choice is always picked, and a lone one is a fact. */
function AccountChips({
  label,
  accounts,
  value,
  onChange,
  asked,
  testID,
}: {
  readonly label: string;
  readonly accounts: readonly PayAccountChoice[];
  readonly value: string;
  readonly onChange: (ref: string) => void;
  /** The drawer picked holds too little, so another place is asked for. */
  readonly asked: boolean;
  readonly testID: string;
}): React.JSX.Element {
  const only = accounts.length === 1 ? accounts[0]! : null;
  // Nothing to choose: the one place the money moves is a fact, not a control.
  if (only !== null) {
    return (
      <View style={styles.gap}>
        <Line label={label} value={only.name ?? drawerSourceLabel(null, false)} testID={testID} />
      </View>
    );
  }
  return (
    <View style={styles.gap}>
      <AskedPart asked={asked}>
        <Text style={styles.fieldLabel}>{label}</Text>
        <SegmentedControl
          options={accounts.map((account) => ({
            value: account.ref,
            label: account.name ?? drawerSourceLabel(null, false),
          }))}
          value={value}
          onChange={onChange}
          testID={testID}
        />
      </AskedPart>
    </View>
  );
}

/** A whole percent, 1 to 100; a comma typed stays, for the form to refuse. */
function PercentField({
  label,
  digits,
  onChange,
  testID,
}: {
  readonly label: string;
  readonly digits: string;
  readonly onChange: (digits: string) => void;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <TextInput
      label={label}
      value={digits}
      onChangeText={(text) => {
        onChange(percentTyped(text));
      }}
      keyboardType="decimal-pad"
      selectTextOnFocus
      suffix="%"
      errorMessage={percentFault(digits)}
      testID={testID}
    />
  );
}

// ── kasbon ─────────────────────────────────────────────────────────────────────────────────────

export function KasbonStep({
  chrome,
  userId,
  onDone,
  onCancel,
  onRegisterDiscardGuard,
  testID = 'pay.kasbon',
}: StepProps & {
  /** The person it is for; null picks one in the step. */
  readonly userId: string | null;
  readonly onDone: (
    outcome: 'given' | 'asked',
    given: { readonly userId: string; readonly amount: number },
  ) => void;
}): React.JSX.Element {
  const form = useKasbonForm(userId, onDone);
  const runtime = usePayRuntime();
  const chosen = form.userId === null ? null : (runtime.nameOf(form.userId) ?? null);
  const leave = useStepLeave(form.dirty, { chrome, onCancel, onRegisterDiscardGuard }, testID);
  const { runner, amount, missing, asks } = form;
  const owed = form.current === 0 || chosen === null ? null : form.current;
  const tooMuch = cutAboveSalary(form.plan?.installment ?? null, form.salary);
  // A store with many people finds one by name in a step of its own; the form keeps what was typed.
  const [picking, setPicking] = useState(false);
  const people = form.people.map((person) => ({ id: person.id, title: person.name }));

  if (picking) {
    return (
      <PickStep
        chrome={chrome}
        title={tpay('pay.kasbon.person')}
        options={people}
        value={form.userId}
        onPick={(id) => {
          form.setUserId(id);
          setPicking(false);
        }}
        onCancel={() => setPicking(false)}
        searchHint={tpay('pay.kasbon.personSearch')}
        testID={`${testID}.personPick`}
      />
    );
  }

  return (
    <FlowScreen
      chrome={chrome}
      title={
        userId === null || chosen === null
          ? tpay('pay.kasbon.title')
          : tpay('pay.kasbon.titleFor', { name: chosen })
      }
      dirty="asks"
      onBack={leave.onBack}
      overlay={leave.overlay}
      primaryLabel={
        asks
          ? tpay('pay.kasbon.ask')
          : amount === null || amount === 0
            ? tpay('pay.kasbon.saveEmpty')
            : tpay('pay.kasbon.save', { amount: formatMoney(amount) })
      }
      onPrimary={form.submit}
      primaryDisabled={missing !== null}
      primaryHint={missing !== null ? tpay(missing) : undefined}
      busy={runner.busy}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      testID={testID}
    >
      {userId === null ? (
        <AskedPart asked={missing === 'pay.kasbon.missingPerson'}>
          <Text style={styles.fieldLabel}>{tpay('pay.kasbon.person')}</Text>
          <View testID={`${testID}.people`}>
            <PickField
              options={people}
              value={form.userId}
              onChange={form.setUserId}
              onOpen={() => setPicking(true)}
              placeholder={tpay('pay.kasbon.personPick')}
              testID={`${testID}.person`}
            />
          </View>
        </AskedPart>
      ) : null}
      {owed === null ? null : (
        <Text style={userId === null ? styles.hintGap : styles.hint} testID={`${testID}.current`}>
          {owed < 0
            ? tpay('pay.kasbon.currentOver', { amount: formatMoney(-owed) })
            : tpay('pay.kasbon.current', { amount: formatMoney(owed) })}
        </Text>
      )}
      <View style={owed !== null ? styles.underOwed : userId === null ? styles.gap : undefined}>
        <AskedPart
          asked={
            missing === 'pay.kasbon.missingAmount' ||
            missing === 'pay.kasbon.aboveDrawer' ||
            missing === 'pay.kasbon.alreadyAsked'
          }
        >
          <AmountField
            label={tpay('pay.kasbon.amount')}
            digits={form.digits}
            onChange={form.setDigits}
            testID={`${testID}.amount`}
          />
        </AskedPart>
        {asks ? (
          <Text style={styles.hint} testID={`${testID}.asks`}>
            {tpay('pay.kasbon.needsOwner')}
          </Text>
        ) : null}
      </View>
      <View style={styles.gap}>
        <AskedPart
          asked={
            missing === 'pay.kasbon.missingInstallment' ||
            missing === 'pay.kasbon.installmentTooHigh'
          }
        >
          <AmountField
            label={tpay('pay.kasbon.installment')}
            digits={form.installmentDigits}
            onChange={form.setInstallmentDigits}
            testID={`${testID}.installment`}
          />
        </AskedPart>
        {/* A cut above the salary is not paid off that fast: the warning stands instead. */}
        {tooMuch === null ? (
          <Text style={styles.hint} testID={`${testID}.plan`}>
            {kasbonPlanText(form.current, form.plan)}
          </Text>
        ) : (
          <View style={styles.warn}>
            <Banner variant="warning" message={tooMuch} testID={`${testID}.cutAboveSalary`} />
          </View>
        )}
      </View>
      <AccountChips
        label={tpay('pay.kasbon.from')}
        accounts={form.accounts}
        value={form.account}
        onChange={form.setAccount}
        asked={missing === 'pay.kasbon.aboveDrawerOther'}
        testID={`${testID}.accounts`}
      />
      <View style={styles.gap}>
        <AskedPart asked={missing === 'pay.kasbon.missingReason'}>
          <TextInput
            label={tpay('pay.kasbon.reason')}
            value={form.reason}
            onChangeText={form.setReason}
            maxLength={MAX_PAY_NOTE}
            testID={`${testID}.reason`}
          />
        </AskedPart>
      </View>
    </FlowScreen>
  );
}

export function RepayStep({
  chrome,
  userId,
  balance,
  onDone,
  onCancel,
  onRegisterDiscardGuard,
  testID = 'pay.repay',
}: StepProps & {
  readonly userId: string;
  readonly balance: number;
  readonly onDone: (amount: number) => void;
}): React.JSX.Element {
  const form = useRepayForm(userId, balance, onDone);
  const name = usePersonName()(userId);
  const leave = useStepLeave(form.dirty, { chrome, onCancel, onRegisterDiscardGuard }, testID);
  const { runner, amount, missing } = form;

  return (
    <FlowScreen
      chrome={chrome}
      title={tpay('pay.repay.title')}
      dirty="asks"
      onBack={leave.onBack}
      overlay={leave.overlay}
      primaryLabel={
        amount === null || amount === 0
          ? tpay('pay.repay.saveEmpty')
          : tpay('pay.repay.save', { amount: formatMoney(amount) })
      }
      onPrimary={form.submit}
      primaryDisabled={missing !== null}
      primaryHint={missing === null ? undefined : tpay(missing)}
      busy={runner.busy}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      testID={testID}
    >
      {name === '' ? null : (
        <Line
          label={tpay('pay.kasbon.person')}
          value={nameWhole(name)}
          testID={`${testID}.person`}
        />
      )}
      <Line label={tpay('pay.repay.owed')} value={formatMoney(balance)} strong />
      <View style={styles.gap}>
        <AskedPart asked={missing !== null}>
          <AmountField
            label={tpay('pay.repay.amount')}
            digits={form.digits}
            onChange={form.setDigits}
            testID={`${testID}.amount`}
          />
        </AskedPart>
      </View>
      <AccountChips
        label={tpay('pay.repay.into')}
        accounts={form.accounts}
        value={form.account}
        onChange={form.setAccount}
        asked={false}
        testID={`${testID}.accounts`}
      />
      <View style={styles.gap}>
        <TextInput
          label={tpay('pay.repay.note')}
          value={form.note}
          onChangeText={form.setNote}
          maxLength={MAX_PAY_NOTE}
          testID={`${testID}.note`}
        />
      </View>
    </FlowScreen>
  );
}

// ── the monthly payout ─────────────────────────────────────────────────────────────────────────

/** How many of the working days are paid, and what that comes to. */
function PartOfMonth({
  part,
  asked,
  testID,
}: {
  readonly part: NonNullable<ReturnType<typeof usePayMonthForm>['part']>;
  /** The amount for those days is what the line over the button is about. */
  readonly asked: boolean;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <>
      <View style={styles.gap}>
        <QuantityStepper
          label={tpay('pay.payout.partDays')}
          value={part.paid}
          onChange={part.setPaid}
          max={part.working}
          decreaseLabel={tpay('pay.leave.fewer')}
          increaseLabel={tpay('pay.leave.more')}
          caption={tpay('pay.payout.partOf', { working: part.working })}
          testID={`${testID}.partDays`}
        />
      </View>
      <View style={styles.gap}>
        <AskedPart asked={asked}>
          <AmountField
            label={tpay('pay.payout.partSalary')}
            digits={part.digits}
            onChange={part.setDigits}
            testID={`${testID}.partSalary`}
          />
        </AskedPart>
      </View>
    </>
  );
}

export function PayMonthStep({
  chrome,
  statement,
  name,
  at,
  onDone,
  onPayInstead,
  onCancel,
  onRegisterDiscardGuard,
  testID = 'pay.payout',
}: StepProps & {
  readonly statement: PayStatement;
  /** Who is paid, named in the title so the wrong person is never paid. */
  readonly name: string;
  /** When the figures were read: commission is counted up to then. */
  readonly at: number;
  readonly onDone: (paid: number) => void;
  /** An earlier month this one would close is paid first. */
  readonly onPayInstead: (statement: PayStatement) => void;
}): React.JSX.Element {
  const form = usePayMonthForm(statement, at, onDone);
  const leave = useStepLeave(form.dirty, { chrome, onCancel, onRegisterDiscardGuard }, testID);
  const { runner, figures, kasbon, missing } = form;
  const month = monthText(statement.month);
  const carried = statement.commission.owed - figures.commission;
  const pending = statement.commission.pending;
  const how = howCounted(statement, figures);

  return (
    <FlowScreen
      chrome={chrome}
      title={tpay('pay.payout.title', { name: nameWhole(name) })}
      dirty="asks"
      onBack={leave.onBack}
      overlay={leave.overlay}
      primaryLabel={tpay('pay.payout.save', { amount: formatMoney(figures.paid) })}
      onPrimary={form.submit}
      primaryDisabled={missing !== null}
      primaryHint={missing === null ? undefined : tpay(missing)}
      busy={runner.busy}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      testID={testID}
    >
      <View style={styles.monthRow}>
        <Text style={styles.heading}>{month}</Text>
        {form.part === null ? null : (
          <View style={styles.atEnd}>
            <TextButton
              label={tpay(form.part.open ? 'pay.payout.whole' : 'pay.payout.part')}
              edge="end"
              onPress={() => form.part?.setOpen(!form.part.open)}
              testID={`${testID}.part`}
            />
          </View>
        )}
      </View>
      {form.closes === null ? null : (
        <View style={styles.gap}>
          <Banner
            variant="warning"
            message={tpay('pay.payout.closes', {
              open: monthText(form.closes.month),
              month,
            })}
            actionLabel={tpay('pay.person.payMonth', { month: monthText(form.closes.month) })}
            onAction={() => onPayInstead(statementFor(statement, form.closes!))}
            testID={`${testID}.closes`}
          />
        </View>
      )}
      {form.salaries.length === 0 ? null : (
        <View style={styles.gap}>
          <Text style={styles.fieldLabel}>{tpay('pay.payout.salaryChanged')}</Text>
          <SegmentedControl
            options={salaryChoices(statement.month, form.salaries)}
            value={String(form.whole)}
            onChange={(value) => form.setWhole(Number(value))}
            testID={`${testID}.salaries`}
          />
        </View>
      )}
      {form.part?.open === true ? (
        <PartOfMonth
          part={form.part}
          asked={missing !== null && missing === form.part.missing}
          testID={testID}
        />
      ) : null}
      {/* The kasbon taken this month first: the sum below follows it. */}
      {kasbon.balance > 0 ? (
        <View style={styles.gap}>
          <AskedPart asked={missing === 'pay.payout.deductionTooHigh'}>
            <AmountField
              label={tpay('pay.payout.deductionField')}
              digits={form.deductionDigits}
              onChange={form.setDeductionDigits}
              testID={`${testID}.deductionField`}
            />
          </AskedPart>
          <Text style={styles.hint}>
            {tpay('pay.payout.deductionHint', {
              balance: formatMoney(kasbon.balance),
              usual: formatMoney(form.usual.deduction),
            })}
          </Text>
        </View>
      ) : null}
      {form.noteLabel !== null ? (
        <View style={styles.gap}>
          <AskedPart
            asked={missing === 'pay.payout.missingNote' || missing === 'pay.payout.missingPartNote'}
          >
            <TextInput
              label={tpay(form.noteLabel)}
              value={form.note}
              onChangeText={form.setNote}
              maxLength={MAX_PAY_NOTE}
              testID={`${testID}.note`}
            />
          </AskedPart>
        </View>
      ) : null}
      <View style={[styles.sum, styles.gap]}>
        <Line label={tpay('pay.payout.salary')} value={formatMoney(figures.salary)} />
        <Line
          label={tpay('pay.payout.commission')}
          value={formatMoney(figures.commission)}
          testID={`${testID}.commission`}
        />
        {figures.bonus > 0 ? (
          <Line
            label={tpay('pay.payout.bonus')}
            value={formatMoney(figures.bonus)}
            testID={`${testID}.bonus`}
          />
        ) : null}
        {figures.bpjs > 0 ? (
          <Line
            label={tpay('pay.payout.bpjs')}
            value={formatMoney(-figures.bpjs)}
            testID={`${testID}.bpjs`}
          />
        ) : null}
        {figures.pph21 === 0 && !(statement.taxOn && figures.taxMethod === 'year') ? null : (
          <Line
            label={tpay(
              figures.pph21 < 0
                ? 'pay.payout.pph21Refund'
                : figures.taxMethod === 'year'
                  ? 'pay.payout.pph21Settled'
                  : 'pay.payout.pph21',
            )}
            value={formatMoney(-figures.pph21)}
            testID={`${testID}.pph21`}
          />
        )}
        {kasbon.balance > 0 ? (
          <Line
            label={tpay('pay.payout.deduction')}
            value={formatMoney(-figures.deduction)}
            testID={`${testID}.deduction`}
          />
        ) : null}
        <View style={styles.divider} />
        <Line
          label={tpay('pay.payout.total')}
          value={formatMoney(figures.paid)}
          strong
          testID={`${testID}.paid`}
        />
      </View>
      {how.bpjs === null ? null : <Text style={styles.hint}>{how.bpjs}</Text>}
      {how.tax === null ? null : (
        <Text style={styles.hint} testID={`${testID}.pph21How`}>
          {how.tax}
        </Text>
      )}
      {carried < 0 ? (
        <Text style={styles.hint}>
          {tpay('pay.payout.carry', { amount: formatMoney(-carried) })}
        </Text>
      ) : null}
      {pending > 0 ? (
        <Text style={styles.hint}>{tpay('pay.payout.pending', { count: pending })}</Text>
      ) : null}
      <AccountChips
        label={tpay('pay.payout.from')}
        accounts={form.accounts}
        value={form.account}
        onChange={form.setAccount}
        asked={missing === 'pay.payout.aboveDrawerOther'}
        testID={`${testID}.accounts`}
      />
    </FlowScreen>
  );
}

// ── terms and the store's rate ─────────────────────────────────────────────────────────────────

export function TermsStep({
  chrome,
  userId,
  name,
  terms,
  storePercent,
  bpjs,
  tax,
  onDone,
  onCancel,
  onRegisterDiscardGuard,
  testID = 'pay.terms',
}: StepProps & {
  readonly userId: string;
  readonly name: string;
  readonly terms: PayTerms | null;
  /** The store's rate now; null while commission is off. */
  readonly storePercent: number | null;
  /** Whether the business holds BPJS back, and this person's programmes. */
  readonly bpjs: { readonly on: boolean; readonly terms: BpjsTerms | null };
  /** Whether the business holds PPh 21 back, and this person's PTKP status. */
  readonly tax: { readonly on: boolean; readonly ptkp: PtkpStatus | null };
  readonly onDone: () => void;
}): React.JSX.Element {
  const form = useTermsForm(userId, terms, bpjs, tax, onDone);
  const leave = useStepLeave(form.dirty, { chrome, onCancel, onRegisterDiscardGuard }, testID);
  const { runner, missing } = form;

  return (
    <FlowScreen
      chrome={chrome}
      title={tpay('pay.terms.title')}
      dirty="asks"
      onBack={leave.onBack}
      overlay={leave.overlay}
      primaryLabel={tpay('pay.terms.save')}
      onPrimary={form.submit}
      primaryDisabled={missing !== null}
      primaryHint={missing === null ? undefined : tpay(missing)}
      busy={runner.busy}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      testID={testID}
    >
      <Text style={styles.heading}>{name}</Text>
      <View style={styles.gap}>
        <AskedPart asked={missing === 'pay.terms.missingSalary'}>
          <AmountField
            label={tpay('pay.terms.salary')}
            digits={form.salaryDigits}
            onChange={form.setSalaryDigits}
            testID={`${testID}.salary`}
          />
        </AskedPart>
        <Text style={styles.hint}>{tpay('pay.terms.salaryHint')}</Text>
      </View>
      <View style={styles.gap}>
        <Text style={styles.fieldLabel}>{tpay('pay.terms.commission')}</Text>
        <SegmentedControl<'store' | 'own'>
          options={[
            {
              value: 'store',
              label:
                storePercent === null
                  ? tpay('pay.terms.followStore')
                  : tpay('pay.terms.followStoreValue', { percent: formatNumber(storePercent) }),
            },
            { value: 'own', label: tpay('pay.terms.own') },
          ]}
          value={form.own ? 'own' : 'store'}
          onChange={(value) => form.setOwn(value === 'own')}
          testID={`${testID}.mode`}
        />
      </View>
      {form.own ? (
        <View style={styles.gap}>
          <AskedPart asked={missing !== null && missing !== 'pay.terms.missingSalary'}>
            <PercentField
              label={tpay('pay.terms.percent')}
              digits={form.percentDigits}
              onChange={form.setPercentDigits}
              testID={`${testID}.percent`}
            />
          </AskedPart>
          <Text style={styles.hint}>{tpay('pay.terms.ownHint')}</Text>
          {storePercent === null ? (
            <View style={styles.warn}>
              <Banner
                variant="warning"
                message={tpay('pay.terms.ownOff')}
                testID={`${testID}.ownOff`}
              />
            </View>
          ) : null}
        </View>
      ) : null}
      {form.bpjs === null ? null : (
        <View style={styles.apart}>
          <Text style={styles.fieldLabel}>{tpay('pay.terms.bpjs')}</Text>
          <CheckGrid
            options={BPJS_PROGRAMMES.map((programme) => ({
              value: programme,
              label: tpay(`pay.bpjs.short.${programme}`),
            }))}
            selected={form.bpjs.programmes}
            onToggle={form.bpjs.toggle}
            testID={`${testID}.bpjs`}
          />
          {form.bpjs.programmes.length === 0 ? null : (
            <View style={styles.gap}>
              <AmountField
                label={tpay('pay.terms.bpjsWage')}
                digits={form.bpjs.wageDigits}
                onChange={form.bpjs.setWageDigits}
                testID={`${testID}.bpjsWage`}
              />
              <Text style={styles.hint}>{tpay('pay.terms.bpjsWageHint')}</Text>
            </View>
          )}
        </View>
      )}
      {form.tax === null ? null : (
        <View style={styles.apart}>
          <Text style={styles.fieldLabel}>{tpay('pay.terms.ptkp')}</Text>
          <SegmentedControl
            options={PTKP_STATUSES.map((status) => ({ value: status, label: status }))}
            value={form.tax.ptkp}
            onChange={form.tax.setPtkp}
            testID={`${testID}.ptkp`}
          />
          <Text style={styles.hint}>
            {tax.ptkp === null
              ? `${tpay('pay.terms.ptkpUnset')} ${tpay('pay.terms.ptkpHint')}`
              : tpay('pay.terms.ptkpHint')}
          </Text>
        </View>
      )}
    </FlowScreen>
  );
}

/** A rate typed with up to two decimals ("0,24"), as a percent. */
function RateField({
  label,
  text,
  onChange,
  asked,
  testID,
}: {
  readonly label: string;
  readonly text: string;
  readonly onChange: (text: string) => void;
  readonly asked: boolean;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <View style={styles.rate}>
      <AskedPart asked={asked}>
        <TextInput
          label={label}
          value={text}
          onChangeText={(typed) => onChange(typed.replace(/[^\d,.]/g, '').slice(0, 5))}
          keyboardType="decimal-pad"
          selectTextOnFocus
          suffix="%"
          testID={testID}
        />
      </AskedPart>
    </View>
  );
}

/** BPJS for the whole business: on or off, and each programme's shares and cap. */
export function BpjsStep({
  chrome,
  current,
  onDone,
  onCancel,
  onRegisterDiscardGuard,
  testID = 'pay.bpjs',
}: StepProps & {
  readonly current: BpjsSettingRow;
  readonly onDone: () => void;
}): React.JSX.Element {
  const form = useBpjsForm(current, onDone);
  const leave = useStepLeave(form.dirty, { chrome, onCancel, onRegisterDiscardGuard }, testID);
  const { runner, missing } = form;
  return (
    <FlowScreen
      chrome={chrome}
      title={tpay('pay.bpjs.title')}
      dirty="asks"
      onBack={leave.onBack}
      overlay={leave.overlay}
      primaryLabel={tpay('pay.bpjs.save')}
      onPrimary={form.submit}
      primaryDisabled={missing !== null}
      primaryHint={missing === null ? undefined : tpay(missing)}
      busy={runner.busy}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      testID={testID}
    >
      <SwitchRow
        label={tpay('pay.bpjs.on')}
        caption={tpay('pay.bpjs.onHint')}
        value={form.on}
        onValueChange={form.setOn}
        testID={`${testID}.on`}
      />
      {form.on ? (
        <>
          <Text style={styles.caption}>{tpay('pay.bpjs.ratesHint')}</Text>
          {BPJS_PROGRAMMES.map((programme) => (
            <View key={programme} style={styles.apart} testID={`${testID}.${programme}`}>
              <Text style={styles.subheading}>{tpay(`pay.bpjs.programme.${programme}`)}</Text>
              <View style={styles.rates}>
                {WORKER_PROGRAMMES.includes(programme) ? (
                  <RateField
                    label={tpay('pay.bpjs.worker')}
                    text={form.fields[programme].worker}
                    onChange={(text) => form.set(programme, 'worker', text)}
                    asked={form.asks === `${programme}.worker`}
                    testID={`${testID}.${programme}.worker`}
                  />
                ) : null}
                <RateField
                  label={tpay('pay.bpjs.store')}
                  text={form.fields[programme].store}
                  onChange={(text) => form.set(programme, 'store', text)}
                  asked={form.asks === `${programme}.store`}
                  testID={`${testID}.${programme}.store`}
                />
              </View>
              {CAPPED_PROGRAMMES.includes(programme) ? (
                <View style={styles.gap}>
                  <AskedPart asked={form.asks === `${programme}.cap`}>
                    <AmountField
                      label={tpay('pay.bpjs.cap')}
                      digits={form.fields[programme].cap}
                      onChange={(digits) => form.set(programme, 'cap', digits)}
                      testID={`${testID}.${programme}.cap`}
                    />
                  </AskedPart>
                </View>
              ) : null}
            </View>
          ))}
        </>
      ) : null}
      <View style={styles.apart}>
        <SwitchRow
          label={tpay('pay.bpjs.taxOn')}
          caption={tpay('pay.bpjs.taxOnHint')}
          value={form.taxOn}
          onValueChange={form.setTaxOn}
          testID={`${testID}.taxOn`}
        />
      </View>
    </FlowScreen>
  );
}

export function StoreCommissionStep({
  chrome,
  current,
  onSetBpjs,
  onDone,
  onCancel,
  onRegisterDiscardGuard,
  testID = 'pay.storeCommission',
}: StepProps & {
  readonly current: StoreRates;
  /** On to BPJS and PPh 21, which many stores never turn on, so Gaji itself does not name them. */
  readonly onSetBpjs: (() => void) | undefined;
  readonly onDone: () => void;
}): React.JSX.Element {
  const form = useStoreCommissionForm(current, onDone);
  const leave = useStepLeave(form.dirty, { chrome, onCancel, onRegisterDiscardGuard }, testID);
  const { runner, missing } = form;

  return (
    <FlowScreen
      chrome={chrome}
      title={tpay('pay.storeCommission.title')}
      dirty="asks"
      onBack={leave.onBack}
      overlay={leave.overlay}
      primaryLabel={tpay('pay.storeCommission.save')}
      onPrimary={form.submit}
      primaryDisabled={missing !== null}
      primaryHint={missing === null ? undefined : tpay(missing)}
      busy={runner.busy}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      testID={testID}
    >
      <SwitchRow
        label={tpay('pay.storeCommission.on')}
        caption={tpay('pay.storeCommission.hint')}
        value={form.servisan.on}
        onValueChange={form.servisan.setOn}
        testID={`${testID}.on`}
      />
      {form.servisan.on ? (
        <View style={styles.gap}>
          <AskedPart asked={form.servisan.missing !== null}>
            <PercentField
              label={tpay('pay.storeCommission.percent')}
              digits={form.servisan.percentDigits}
              onChange={form.servisan.setPercentDigits}
              testID={`${testID}.percent`}
            />
          </AskedPart>
        </View>
      ) : null}
      <View style={styles.apart}>
        <SwitchRow
          label={tpay('pay.storeCommission.installOn')}
          caption={tpay('pay.storeCommission.installHint')}
          value={form.install.on}
          onValueChange={form.install.setOn}
          testID={`${testID}.installOn`}
        />
      </View>
      {form.install.on ? (
        <View style={styles.gap}>
          <AskedPart asked={form.servisan.missing === null && form.install.missing !== null}>
            <PercentField
              label={tpay('pay.storeCommission.installPercent')}
              digits={form.install.percentDigits}
              onChange={form.install.setPercentDigits}
              testID={`${testID}.installPercent`}
            />
          </AskedPart>
        </View>
      ) : null}
      <View style={styles.apart}>
        <SwitchRow
          label={tpay('pay.storeCommission.salesOn')}
          caption={tpay('pay.storeCommission.salesHint')}
          value={form.sales.on}
          onValueChange={form.sales.setOn}
          testID={`${testID}.salesOn`}
        />
      </View>
      {form.sales.on ? (
        <View style={styles.gap}>
          <AskedPart
            asked={
              form.servisan.missing === null &&
              form.install.missing === null &&
              form.sales.missing !== null
            }
          >
            <PercentField
              label={tpay('pay.storeCommission.percent')}
              digits={form.sales.percentDigits}
              onChange={form.sales.setPercentDigits}
              testID={`${testID}.salesPercent`}
            />
          </AskedPart>
        </View>
      ) : null}
      {onSetBpjs === undefined || form.dirty ? null : (
        <View style={styles.apart}>
          <TextButton
            label={tpay('pay.bpjs.setLink')}
            onPress={onSetBpjs}
            testID={`${testID}.setBpjs`}
          />
        </View>
      )}
    </FlowScreen>
  );
}

// ── commission by hand ─────────────────────────────────────────────────────────────────────────

export function AdjustStep({
  chrome,
  userId,
  name,
  owed,
  onDone,
  onCancel,
  onRegisterDiscardGuard,
  testID = 'pay.adjust',
}: StepProps & {
  readonly userId: string;
  readonly name: string;
  /** Their commission not paid yet, which the correction changes. */
  readonly owed: number;
  readonly onDone: () => void;
}): React.JSX.Element {
  const form = useAdjustForm(userId, owed, onDone);
  const leave = useStepLeave(form.dirty, { chrome, onCancel, onRegisterDiscardGuard }, testID);
  const { runner, missing } = form;

  return (
    <FlowScreen
      chrome={chrome}
      title={tpay('pay.adjust.title')}
      dirty="asks"
      onBack={leave.onBack}
      overlay={
        form.confirming === null ? (
          leave.overlay
        ) : (
          <ConfirmSheet
            {...adjustCopy(form.confirming, name)}
            confirmLabel={tpay('pay.adjust.save')}
            tone="primary"
            onConfirm={form.confirm}
            cancelLabel={t('core.action.back')}
            onCancel={form.keep}
            testID={`${testID}.confirm`}
          />
        )
      }
      primaryLabel={tpay('pay.adjust.save')}
      onPrimary={form.submit}
      primaryDisabled={missing !== null}
      primaryHint={missing === null ? undefined : tpay(missing)}
      busy={runner.busy}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      testID={testID}
    >
      <Text style={styles.heading}>{name}</Text>
      <View style={styles.gap}>
        <SegmentedControl<'add' | 'deduct'>
          options={[
            { value: 'deduct', label: tpay('pay.adjust.deduct') },
            { value: 'add', label: tpay('pay.adjust.add') },
          ]}
          value={form.direction}
          onChange={form.setDirection}
          testID={`${testID}.direction`}
        />
      </View>
      <View style={styles.gap}>
        <AskedPart asked={missing === 'pay.adjust.missingAmount'}>
          <AmountField
            label={tpay('pay.adjust.amount')}
            digits={form.digits}
            onChange={form.setDigits}
            testID={`${testID}.amount`}
          />
        </AskedPart>
      </View>
      <View style={styles.gap}>
        <AskedPart asked={missing === 'pay.adjust.missingReason'}>
          <TextInput
            label={tpay('pay.adjust.reason')}
            value={form.reason}
            onChangeText={form.setReason}
            maxLength={MAX_PAY_NOTE}
            testID={`${testID}.reason`}
          />
        </AskedPart>
      </View>
    </FlowScreen>
  );
}

export function KasbonCutStep({
  chrome,
  userId,
  name,
  kasbon,
  onDone,
  onCancel,
  onRegisterDiscardGuard,
  testID = 'pay.cut',
}: StepProps & {
  readonly userId: string;
  readonly name: string;
  readonly kasbon: KasbonStatement;
  readonly onDone: () => void;
}): React.JSX.Element {
  const form = useKasbonCutForm(userId, kasbon, onDone);
  const leave = useStepLeave(form.dirty, { chrome, onCancel, onRegisterDiscardGuard }, testID);
  const { runner, missing } = form;

  return (
    <FlowScreen
      chrome={chrome}
      title={tpay('pay.kasbon.cutTitle')}
      dirty="asks"
      onBack={leave.onBack}
      overlay={leave.overlay}
      primaryLabel={tpay('pay.adjust.save')}
      onPrimary={form.submit}
      primaryDisabled={missing !== null}
      primaryHint={missing === null ? undefined : tpay(missing)}
      busy={runner.busy}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      testID={testID}
    >
      <Text style={styles.heading}>{name}</Text>
      <View style={[styles.sum, styles.gap]}>
        <Line label={tpay('pay.kasbon.left')} value={formatMoney(kasbon.balance)} />
        <Line label={tpay('pay.kasbon.cutNow')} value={formatMoney(kasbon.installment)} />
      </View>
      <View style={styles.gap}>
        <AskedPart asked={missing !== null}>
          <AmountField
            label={tpay('pay.kasbon.cutNew')}
            digits={form.digits}
            onChange={form.setDigits}
            testID={`${testID}.amount`}
          />
        </AskedPart>
        <Text style={styles.hint} testID={`${testID}.plan`}>
          {kasbonPlanText(null, form.plan)}
        </Text>
      </View>
    </FlowScreen>
  );
}

export function TaxOpeningStep({
  chrome,
  userId,
  name,
  ask,
  bpjs,
  onDone,
  onCancel,
  onRegisterDiscardGuard,
  testID = 'pay.taxOpening',
}: StepProps & {
  readonly userId: string;
  readonly name: string;
  readonly ask: TaxOpeningAsk;
  readonly bpjs: BpjsTerms | null;
  readonly onDone: () => void;
}): React.JSX.Element {
  const form = useTaxOpeningForm(userId, ask, bpjs, onDone);
  const leave = useStepLeave(form.dirty, { chrome, onCancel, onRegisterDiscardGuard }, testID);
  const { runner, missing } = form;

  return (
    <FlowScreen
      chrome={chrome}
      title={tpay('pay.taxOpening.title')}
      dirty="asks"
      onBack={leave.onBack}
      overlay={leave.overlay}
      primaryLabel={tpay('pay.adjust.save')}
      onPrimary={form.submit}
      primaryDisabled={missing !== null}
      primaryHint={missing === null ? undefined : tpay(missing)}
      busy={runner.busy}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      testID={testID}
    >
      <Text style={styles.heading}>{name}</Text>
      <Text style={styles.body}>{tpay('pay.taxOpening.hint', { year: ask.year })}</Text>
      <View style={styles.gap}>
        <QuantityStepper
          label={tpay('pay.taxOpening.months')}
          value={form.months}
          onChange={form.setMonths}
          min={1}
          max={ask.months}
          decreaseLabel={tpay('pay.taxOpening.fewer')}
          increaseLabel={tpay('pay.taxOpening.more')}
          testID={`${testID}.months`}
        />
      </View>
      <View style={styles.gap}>
        <AskedPart asked={missing === 'pay.taxOpening.missingGross'}>
          <AmountField
            label={tpay('pay.taxOpening.gross')}
            digits={form.grossDigits}
            onChange={form.setGross}
            testID={`${testID}.gross`}
          />
        </AskedPart>
      </View>
      <View style={styles.gap}>
        <AskedPart asked={missing === 'pay.taxOpening.aboveGross'}>
          <AmountField
            label={tpay('pay.taxOpening.held')}
            digits={form.heldDigits}
            onChange={form.setHeld}
            testID={`${testID}.held`}
          />
        </AskedPart>
      </View>
      {form.pension === null ? null : (
        <View style={styles.gap}>
          <AmountField
            label={tpay('pay.taxOpening.pension')}
            digits={form.pension.digits}
            onChange={form.pension.set}
            testID={`${testID}.pension`}
          />
        </View>
      )}
    </FlowScreen>
  );
}

// ── THR and bonus ─────────────────────────────────────────────────────────────────────────────

export function ThrTermsStep({
  chrome,
  userId,
  name,
  terms,
  now,
  onDone,
  onCancel,
  onRegisterDiscardGuard,
  testID = 'pay.thrTerms',
}: StepProps & {
  readonly userId: string;
  readonly name: string;
  readonly terms: ThrTerms | null;
  readonly now: number;
  readonly onDone: () => void;
}): React.JSX.Element {
  const form = useThrTermsForm(userId, terms, onDone);
  const leave = useStepLeave(form.dirty, { chrome, onCancel, onRegisterDiscardGuard }, testID);
  const { runner, missing } = form;
  return (
    <FlowScreen
      chrome={chrome}
      title={tpay('pay.thr.formTitle', { name: nameWhole(name) })}
      dirty="asks"
      onBack={leave.onBack}
      overlay={leave.overlay}
      primaryLabel={tpay('pay.thr.save')}
      onPrimary={form.submit}
      primaryDisabled={missing !== null}
      primaryHint={missing === null ? undefined : tpay(missing)}
      busy={runner.busy}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      testID={testID}
    >
      <AskedPart asked={missing === 'pay.thr.missingHoliday'}>
        <Text style={styles.fieldLabel}>{tpay('pay.thr.forHoliday')}</Text>
        <SegmentedControl<ThrHoliday>
          options={THR_HOLIDAYS.map((holiday) => ({ value: holiday, label: holidayName(holiday) }))}
          value={form.holiday}
          onChange={form.setHoliday}
          testID={`${testID}.holiday`}
        />
      </AskedPart>
      <View style={styles.gap}>
        <AskedPart asked={missing === 'pay.thr.missingStart'}>
          <DayField
            label={tpay('pay.thr.startDay')}
            value={form.startAt}
            onChange={form.setStartAt}
            now={now}
            max={now}
            years
            testID={`${testID}.startDay`}
          />
        </AskedPart>
        <Text style={styles.hint}>{tpay('pay.thr.formHint')}</Text>
      </View>
    </FlowScreen>
  );
}

/** How PPh 21 counts money handed over now: with the next pay, or held back from it here. */
function HandedTaxNote({
  statement,
  handed,
  testID,
}: {
  readonly statement: PayStatement;
  readonly handed: HandedOver;
  readonly testID: string;
}): React.JSX.Element | null {
  if (!statement.taxOn) return null;
  if (statement.taxNow === null) return <Text style={styles.hint}>{tpay('pay.thr.taxHint')}</Text>;
  const line = handedTaxLine(handed);
  if (line === null) return <Text style={styles.hint}>{tpay('pay.thr.taxDone')}</Text>;
  return (
    <View style={styles.taxed}>
      <Line label={line.label} value={line.amount} testID={`${testID}.pph21`} />
      <Line
        label={tpay('pay.thr.received')}
        value={formatMoney(handed.paid)}
        strong
        testID={`${testID}.paid`}
      />
      <Text style={styles.hint}>{tpay('pay.thr.taxNow')}</Text>
    </View>
  );
}

export function PayThrStep({
  chrome,
  statement,
  name,
  due,
  onDone,
  onCancel,
  onRegisterDiscardGuard,
  testID = 'pay.payThr',
}: StepProps & {
  readonly statement: PayStatement;
  readonly name: string;
  readonly due: ThrDue;
  readonly onDone: () => void;
}): React.JSX.Element {
  const form = usePayThrForm(statement, due, onDone);
  const leave = useStepLeave(form.dirty, { chrome, onCancel, onRegisterDiscardGuard }, testID);
  const { runner, missing } = form;
  const facts = thrFacts(due);
  return (
    <FlowScreen
      chrome={chrome}
      title={tpay('pay.thr.payTitle', { name: nameWhole(name) })}
      dirty="asks"
      onBack={leave.onBack}
      overlay={leave.overlay}
      primaryLabel={tpay('pay.payout.save', { amount: formatMoney(form.handed.paid) })}
      onPrimary={form.submit}
      primaryDisabled={missing !== null}
      primaryHint={missing === null ? undefined : tpay(missing)}
      busy={runner.busy}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      testID={testID}
    >
      <View style={styles.sum}>
        <Line label={tpay('pay.thr.forHoliday')} value={facts.holiday} />
        <Line label={tpay('pay.thr.byRule')} value={facts.amount} testID={`${testID}.rule`} />
        <Text style={styles.hint}>{facts.basis}</Text>
      </View>
      <View style={styles.gap}>
        <AskedPart
          asked={missing === 'pay.thr.missingAmount' || missing === 'pay.payout.aboveDrawer'}
        >
          <AmountField
            label={tpay('pay.thr.payAmount')}
            digits={form.digits}
            onChange={form.setDigits}
            testID={`${testID}.amount`}
          />
        </AskedPart>
        <HandedTaxNote statement={statement} handed={form.handed} testID={testID} />
      </View>
      {form.changed ? (
        <View style={styles.gap}>
          <AskedPart asked={missing === 'pay.thr.missingNote'}>
            <TextInput
              label={tpay('pay.thr.note')}
              value={form.note}
              onChangeText={form.setNote}
              maxLength={MAX_PAY_NOTE}
              testID={`${testID}.note`}
            />
          </AskedPart>
        </View>
      ) : null}
      <AccountChips
        label={tpay('pay.payout.from')}
        accounts={form.accounts}
        value={form.account}
        onChange={form.setAccount}
        asked={missing === 'pay.payout.aboveDrawerOther'}
        testID={`${testID}.accounts`}
      />
    </FlowScreen>
  );
}

export function BonusStep({
  chrome,
  statement,
  name,
  onDone,
  onCancel,
  onRegisterDiscardGuard,
  testID = 'pay.bonus',
}: StepProps & {
  readonly statement: PayStatement;
  readonly name: string;
  readonly onDone: (when: 'now' | 'pay') => void;
}): React.JSX.Element {
  const form = useBonusForm(statement, onDone);
  const leave = useStepLeave(form.dirty, { chrome, onCancel, onRegisterDiscardGuard }, testID);
  const { runner, amount, missing } = form;
  return (
    <FlowScreen
      chrome={chrome}
      title={tpay('pay.bonus.title', { name: nameWhole(name) })}
      dirty="asks"
      onBack={leave.onBack}
      overlay={leave.overlay}
      primaryLabel={
        amount === null || amount === 0
          ? tpay('pay.bonus.saveEmpty')
          : tpay(form.when === 'now' ? 'pay.payout.save' : 'pay.bonus.saveLater', {
              amount: formatMoney(form.handed.paid),
            })
      }
      onPrimary={form.submit}
      primaryDisabled={missing !== null}
      primaryHint={missing === null ? undefined : tpay(missing)}
      busy={runner.busy}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      testID={testID}
    >
      <AskedPart
        asked={missing === 'pay.bonus.missingAmount' || missing === 'pay.payout.aboveDrawer'}
      >
        <AmountField
          label={tpay('pay.bonus.amount')}
          digits={form.digits}
          onChange={form.setDigits}
          testID={`${testID}.amount`}
        />
      </AskedPart>
      <View style={styles.gap}>
        <AskedPart asked={missing === 'pay.bonus.missingReason'}>
          <TextInput
            label={tpay('pay.bonus.reason')}
            value={form.reason}
            onChangeText={form.setReason}
            maxLength={MAX_PAY_NOTE}
            testID={`${testID}.reason`}
          />
        </AskedPart>
      </View>
      <View style={styles.gap}>
        <Text style={styles.fieldLabel}>{tpay('pay.bonus.when')}</Text>
        <SegmentedControl<'now' | 'pay'>
          options={[
            { value: 'now', label: tpay('pay.bonus.now') },
            { value: 'pay', label: tpay('pay.bonus.withPay') },
          ]}
          value={form.when}
          onChange={form.setWhen}
          testID={`${testID}.when`}
        />
        {form.when === 'now' ? (
          <HandedTaxNote statement={statement} handed={form.handed} testID={testID} />
        ) : null}
      </View>
      {form.when === 'now' ? (
        <AccountChips
          label={tpay('pay.payout.from')}
          accounts={form.accounts}
          value={form.account}
          onChange={form.setAccount}
          asked={missing === 'pay.payout.aboveDrawerOther'}
          testID={`${testID}.accounts`}
        />
      ) : null}
    </FlowScreen>
  );
}

// ── cancelling a mistake ───────────────────────────────────────────────────────────────────────

/** A cancel or a write-off: what it undoes, said once, and a reason before the danger button. */
export function UndoStep({
  chrome,
  undo,
  name,
  onDone,
  onCancel,
  onRegisterDiscardGuard,
  testID = 'pay.undo',
}: StepProps & {
  readonly undo: PayUndo;
  /** Whose record it is. */
  readonly name: string;
  readonly onDone: () => void;
}): React.JSX.Element {
  const form = useUndoForm(undo, onDone);
  const leave = useStepLeave(form.dirty, { chrome, onCancel, onRegisterDiscardGuard }, testID);
  const copy = undoCopy(undo);

  return (
    <FlowScreen
      chrome={chrome}
      title={copy.title}
      dirty="asks"
      onBack={leave.onBack}
      overlay={leave.overlay}
      primaryLabel={copy.confirm}
      primaryVariant="destructive"
      onPrimary={form.submit}
      primaryDisabled={form.missing !== null}
      primaryHint={form.missing === null ? undefined : tpay(form.missing)}
      busy={form.runner.busy}
      errorCode={form.runner.errorCode}
      onClearError={form.runner.clearError}
      testID={testID}
    >
      <View style={styles.sum}>
        {undoFacts(undo, name).map((fact) => (
          <Line
            key={fact.key}
            label={fact.label}
            value={fact.value}
            testID={`${testID}.${fact.key}`}
          />
        ))}
      </View>
      <Text style={[styles.body, styles.gap]}>{copy.message}</Text>
      <View style={styles.gap}>
        <AskedPart asked={form.missing !== null}>
          <TextInput
            label={tpay('pay.undo.reason')}
            value={form.reason}
            onChangeText={form.setReason}
            maxLength={MAX_PAY_NOTE}
            testID={`${testID}.reason`}
          />
        </AskedPart>
      </View>
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  monthRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: space.md,
  },
  // At the end also where a long month leaves it a line of its own.
  atEnd: { marginLeft: 'auto' },
  gap: { marginTop: space.lg },
  apart: {
    marginTop: space.xl,
    paddingTop: space.xl,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: color.border,
  },
  sum: { gap: space.sm },
  taxed: {
    gap: space.sm,
    marginTop: space.md,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: color.surfaceAlt,
  },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: color.border },
  fieldLabel: { ...type.caption, color: color.textMuted, marginBottom: space.sm },
  hint: { ...type.caption, color: color.textMuted, marginTop: space.xs },
  hintGap: { ...type.caption, color: color.textMuted, marginTop: space.sm },
  caption: { ...type.caption, color: color.textMuted },
  // What is owed already stands over the amount to add to it.
  underOwed: { marginTop: space.sm },
  warn: { marginTop: space.sm },
  heading: { ...type.heading, color: color.text },
  subheading: { ...type.bodyBold, color: color.text, marginBottom: space.sm },
  rates: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
  rate: { flexGrow: 1, flexBasis: 120 },
  body: { ...type.body, color: color.text },
});
