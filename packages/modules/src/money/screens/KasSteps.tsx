/**
 * The tasks the Kas board opens, each a full-screen step: Tutup kas (count the drawer), cash out
 * of or into the drawer with a reason, an owner settling a counted difference, a customer paying
 * what they still owe on a phone they already took home, money going back to a customer, and an
 * owner lowering a bill.
 */
import { DayField } from '../../screen-kit/screens/day-field.js';
import { SpendWarningNote } from './SpendWarningNote.js';
import { useReceiveDebt, type MoneyDone } from '../receive-debt.js';
import { useCashCount, useCashMove, type CostPrefill, useSettleCount } from '../cash-forms.js';
import { cashMoveHint } from '../cash-out.js';
import { formatMoney, formatTime } from '@bolusi/i18n';
import {
  Banner,
  border,
  color,
  ConfirmSheet,
  EmptyState,
  Icon,
  numeric,
  PhotoSlot,
  SegmentedControl,
  size,
  space,
  Text,
  TextButton,
  TextInput,
  TileGrid,
  type,
  CoachedView,
} from '@bolusi/ui';
import type { MediaRef } from '@bolusi/schemas';
import { type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  capturedThumbnailRef,
  useThumbnailState,
  type DiscardGuard,
} from '../../screen-kit/index.js';
import { AskedPart } from '../../screen-kit/screens/asked-part.js';
import { ThumbnailView } from '../../screen-kit/screens/photo-thumb.js';
import { useDiscardConfirm } from '../../screen-kit/screens/discard.js';
import { FlowScreen, type ScreenChrome } from '../../screen-kit/screens/views.js';

import { cardsWaiting, useCardMachines } from '../card-settlement-form.js';
import {
  CASH_ACCOUNT,
  FROM_BANK,
  MAX_REASON,
  OTHER_CATEGORY,
  MAX_REFERENCE,
  MONEY_PERMISSION,
  type CountShift,
  type MoveDirection,
} from '../constants.js';
import { ta } from '../../approvals/i18n.js';
import { drawerLabel } from '../drawers.js';
import { tm, type MoneyKey } from '../i18n.js';
import {
  COUNT_OUTCOME,
  OUTCOME_TONE,
  differenceLine,
  differenceTone,
  settleSum,
  type NamedBalance,
  receiveLabel,
} from '../kas.js';
import { rupiah } from '../payment-entry.js';
import type { CashCountRow, DrawerRow } from '../queries.js';
import {
  reduceAmountError,
  reduceHint,
  reduceLimitText,
  refundAmountError,
  refundHint,
  refundLimitText,
  useReduceCharge,
  useRefund,
} from '../refund.js';
import { debtsHeading, type MoneyTarget } from '../kas.js';
import { useMoneyRuntime } from '../runtime.js';

import { AmountField } from './AmountField.js';
import { CostMonthsField } from './CostMonthsField.js';
import { ChangeCheckSheet, PaymentLines } from './PaymentLines.js';

export { AmountField };

export interface StepProps {
  readonly chrome: ScreenChrome;
  readonly onDone: () => void;
  readonly onCancel: () => void;
  /** Hardware back asks through this while something typed would be lost. */
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
}

/** Leaving a step with something typed asks first, from the header back and hardware back alike. */
export function useStepLeave(
  dirty: boolean,
  { onCancel, onRegisterDiscardGuard }: StepProps,
  testID: string,
): { readonly onBack: () => void; readonly overlay: ReactNode } {
  const discard = useDiscardConfirm({
    dirty,
    copy: {
      title: tm('money.discard.title'),
      message: tm('money.discard.message'),
      confirm: tm('money.discard.confirm'),
      keep: tm('money.discard.keep'),
    },
    onRegisterDiscardGuard,
    testID,
  });
  return { onBack: () => discard.requestLeave(onCancel), overlay: discard.overlay };
}

/** A label and its amount on one line. */
export function Line({
  label,
  value,
  strong = false,
  tone = 'text',
  testID,
}: {
  readonly label: string;
  readonly value: string;
  readonly strong?: boolean | undefined;
  /** `danger` for money short (a difference below zero). */
  readonly tone?: 'text' | 'danger' | 'success' | undefined;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  return (
    <View style={styles.line}>
      <Text style={strong ? styles.lineLabelStrong : styles.lineLabel}>{label}</Text>
      {/* Money short reads by its mark as well as its red. */}
      <View style={styles.lineValueRow}>
        {tone === 'text' ? null : (
          <Icon
            name={tone === 'danger' ? 'warning' : 'success'}
            size={size.iconChip}
            color={tone === 'danger' ? color.danger : color.success}
          />
        )}
        <Text
          style={[
            strong ? styles.lineValueStrong : styles.lineValue,
            tone === 'danger' && styles.danger,
            tone === 'success' && styles.success,
          ]}
          testID={testID}
        >
          {value}
        </Text>
      </View>
    </View>
  );
}

// ── Buka kas, Ganti kasir, Tutup kas ──────────────────────────────────────────────────────────────────────────────────

/**
 * Count the drawer. The book's figure is shown so the counter sees the difference before saving;
 * a difference is kept as it is, for an owner to settle.
 */
export function CountCashStep({
  chrome,
  onDone,
  onCancel,
  now,
  shift: asked,
  testID = 'money.count',
  onRegisterDiscardGuard,
  cartsLeft = 0,
  onOpenSell,
  onOpenCards,
}: StepProps & {
  /** The screen's clock: a check left open today is taken up again. */
  readonly now: () => number;
  /** Which count it is; the one the drawer waits for unless named. */
  readonly shift?: CountShift | undefined;
  readonly testID?: string | undefined;
  /** Carts still at Jual on this device (sales' `cartsLeft`): a sale there is not in the drawer yet. */
  readonly cartsLeft?: number | undefined;
  /** Opens Jual, where the carts are; absent where this place cannot. */
  readonly onOpenSell?: (() => void) | undefined;
  /** Opens Settlement EDC, said here while card payments wait for it. */
  readonly onOpenCards?: (() => void) | undefined;
}): React.JSX.Element {
  const {
    runner,
    form,
    setForm,
    note,
    setNote,
    view,
    amount,
    missing,
    shift,
    title,
    shiftHint,
    submit,
    dirty,
    recount,
    drawerLine,
    overtaken,
    late,
  } = useCashCount(asked, onDone, now);
  const leave = useStepLeave(dirty, { chrome, onDone, onCancel, onRegisterDiscardGuard }, testID);
  const cards = cardsWaiting(useCardMachines());

  return (
    <FlowScreen
      chrome={chrome}
      title={title}
      dirty="asks"
      onBack={leave.onBack}
      overlay={leave.overlay}
      primaryLabel={tm(view.next === 'check' ? 'money.count.check' : 'money.count.save')}
      onPrimary={submit}
      primaryDisabled={missing !== null}
      primaryHint={missing ?? undefined}
      question={
        view.mayRecount && view.outcome === 'off' ? tm('money.count.recountHint') : undefined
      }
      busy={runner.busy}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      testID={testID}
    >
      {drawerLine === null ? null : (
        <Text style={styles.fromDrawer} testID={`${testID}.drawer`}>
          {drawerLine}
        </Text>
      )}
      {overtaken === null ? null : (
        <View style={styles.cartsLeft}>
          <Banner variant="info" message={overtaken} testID={`${testID}.overtaken`} />
        </View>
      )}
      {late === null ? null : (
        <View style={styles.cartsLeft}>
          <Banner variant="warning" message={late} testID={`${testID}.late`} />
        </View>
      )}
      {shiftHint === null ? null : (
        <Text style={styles.shiftHint} testID={`${testID}.hint`}>
          {shiftHint}
        </Text>
      )}
      {/* Only a drawer being closed has a sale or a card batch still to finish. */}
      {shift === 'close' && cartsLeft > 0 ? (
        <View style={styles.cartsLeft}>
          <Banner
            variant="warning"
            message={tm('money.count.cartsLeft', { count: cartsLeft })}
            actionLabel={onOpenSell === undefined ? undefined : tm('money.count.openSell')}
            onAction={onOpenSell}
            testID={`${testID}.cartsLeft`}
          />
        </View>
      ) : null}
      {shift === 'close' && cards > 0 && onOpenCards !== undefined ? (
        <View style={styles.cartsLeft}>
          <Banner
            variant="warning"
            message={tm('money.card.beforeCount', { count: cards })}
            actionLabel={tm('money.card.record')}
            onAction={onOpenCards}
            testID={`${testID}.cards`}
          />
        </View>
      ) : null}
      {view.locked && amount !== null ? (
        <CoachedView style={styles.sum} testID={`${testID}.checked`}>
          <Line
            label={tm('money.count.counted')}
            value={formatMoney(amount)}
            strong
            testID={`${testID}.countedValue`}
          />
          {/* Saved when it was checked, and counting again sits beside it, so the bar keeps its
              one action. */}
          {view.keptAt === null && !view.mayRecount ? null : (
            <View style={styles.keptRow}>
              <Text style={styles.kept} testID={`${testID}.keptAt`}>
                {view.keptAt === null
                  ? ''
                  : tm(view.mayRecount ? 'money.count.keptAtOpen' : 'money.count.keptAt', {
                      time: formatTime(view.keptAt),
                    })}
              </Text>
              {view.mayRecount ? (
                <TextButton
                  label={tm('money.count.recount')}
                  icon="retry"
                  edge="end"
                  onPress={recount}
                  testID={`${testID}.recount`}
                />
              ) : null}
            </View>
          )}
        </CoachedView>
      ) : (
        <AmountField
          label={tm('money.count.counted')}
          digits={form.counted}
          onChange={(counted) => setForm({ ...form, counted })}
          testID={`${testID}.counted`}
        />
      )}
      {view.outcome === null ? null : (
        <View style={styles.sum}>
          <Line
            label={tm('money.count.outcome')}
            value={tm(COUNT_OUTCOME[view.outcome])}
            strong
            tone={OUTCOME_TONE[view.outcome]}
            testID={`${testID}.outcome`}
          />
        </View>
      )}
      {view.expected === null ? null : (
        <View style={styles.sum}>
          <Line
            label={tm('money.kas.expected')}
            value={formatMoney(view.expected)}
            testID={`${testID}.expected`}
          />
          {view.difference === null ? null : (
            <Line
              {...differenceLine(view.difference, view.opening)}
              strong
              tone={differenceTone(view.difference)}
              testID={`${testID}.difference`}
            />
          )}
        </View>
      )}
      <View style={styles.gap}>
        <TextInput
          label={tm(view.noteRequired ? 'money.count.reason' : 'money.count.note')}
          value={note}
          onChangeText={setNote}
          maxLength={MAX_REASON}
          testID={`${testID}.note`}
        />
      </View>
    </FlowScreen>
  );
}

// ── cash out or in ─────────────────────────────────────────────────────────────────────────────

/** What is missing is the amount itself, or that the drawer holds less. */
const AMOUNT_GAPS: readonly MoneyKey[] = [
  'money.move.hintAmount',
  'money.move.aboveDrawer',
  'money.move.aboveDrawerAccount',
];

const MOVE_TITLE: Readonly<Record<MoveDirection, MoneyKey>> = {
  out: 'money.kas.moveOut',
  in: 'money.kas.moveIn',
};

/** Cash taken out of the drawer or put in, with a reason; a bank deposit names its account. */
export function MoveCashStep({
  chrome,
  onDone,
  onCancel,
  testID = 'money.move',
  onRegisterDiscardGuard,
  prefill,
  direction,
}: StepProps & {
  readonly testID?: string | undefined;
  /** Whether money leaves or comes in, picked on the board. */
  readonly direction: MoveDirection;
  /** A store cost filled in by Tanya AI, to check and save. */
  readonly prefill?: CostPrefill | null | undefined;
}): React.JSX.Element {
  const move = useCashMove(onDone, prefill, true, direction);
  const { runner, kind, setKind, setAccount, digits, setDigits } = move;
  const { reason, setReason, banks, depositAccount, missing, submit } = move;
  const { targets, to, categories, category, setCategory, ask, blocked } = move;
  const leave = useStepLeave(
    move.dirty,
    { chrome, onDone, onCancel, onRegisterDiscardGuard },
    testID,
  );

  // A store cost's receipt: first where it fills the form (AI reading), else last, as proof.
  const receiptBlock = move.needsReceipt ? (
    <View style={styles.gap}>
      {/* The tile and, in the half beside it, what to photograph without a receipt. */}
      <AskedPart asked={missing === 'money.move.hintReceipt'}>
        <TileGrid min={2} testID={`${testID}.receiptTiles`}>
          <PhotoSlot
            label={tm('money.move.receipt')}
            actionLabel={tm(
              move.receipt === null ? 'money.move.receiptTake' : 'money.move.receiptRetake',
            )}
            image={
              move.receipt === null ? null : (
                <ReceiptThumb receipt={move.receipt} testID={`${testID}.receiptThumb`} />
              )
            }
            onPress={move.takeReceipt}
            testID={`${testID}.receipt`}
          />
          <View style={styles.receiptSide}>
            {move.receiptNote === null ? null : (
              <Text
                style={move.receiptNote.warning ? styles.receiptWarning : styles.receiptHint}
                testID={`${testID}.receiptNote`}
              >
                {move.receiptNote.text}
              </Text>
            )}
            {/* Once a receipt is read, what it said takes the hint's place. */}
            {move.receiptScans && move.receipt !== null ? null : (
              <Text style={styles.receiptHint}>{move.receiptHint}</Text>
            )}
          </View>
        </TileGrid>
      </AskedPart>
    </View>
  ) : null;

  const day =
    move.day === null ? null : (
      <View style={styles.gap}>
        <DayField
          label={tm('money.late.day')}
          value={move.day.value}
          onChange={move.day.set}
          now={move.day.now}
          min={move.day.min}
          max={move.day.now}
          testID={`${testID}.day`}
        />
      </View>
    );

  const note = (
    <View style={styles.gap}>
      <AskedPart asked={missing === 'money.move.hintReason'}>
        <TextInput
          label={move.reasonLabel}
          value={reason}
          onChangeText={setReason}
          // One filled in from a monthly cost or a servisan can be longer than the field is wide.
          multiline="fit"
          maxLength={MAX_REASON}
          testID={`${testID}.reason`}
        />
      </AskedPart>
    </View>
  );

  // What the person checks leads, as on the PC: the amount and what the limit says of it stay in
  // view above the kinds and categories, and a draft from Tanya AI opens with them first.
  const checked = (
    <>
      <View style={styles.gap}>
        <AskedPart asked={missing !== null && AMOUNT_GAPS.includes(missing)}>
          <AmountField
            label={tm('money.pay.amount')}
            digits={digits}
            onChange={setDigits}
            testID={`${testID}.amount`}
          />
        </AskedPart>
        {/* Above the limit the amount says, under it, who decides and what comes after. */}
        {missing === null && !blocked && ask.asking ? (
          <Text style={[styles.hint, styles.receiptWarning]} testID={`${testID}.askHint`}>
            {cashMoveHint(move)}
          </Text>
        ) : null}
        {move.spendWarning === null ? null : (
          <View style={styles.spend}>
            <SpendWarningNote warning={move.spendWarning} testID={`${testID}.spend`} />
          </View>
        )}
        {/* The receipt's own total, where it differs from the amount or was read unclearly. */}
        {move.amountNote === null ? null : (
          <Text style={[styles.hint, styles.receiptWarning]} testID={`${testID}.amountNote`}>
            {move.amountNote}
          </Text>
        )}
      </View>
      {kind === FROM_BANK ? null : note}
    </>
  );

  return (
    <FlowScreen
      chrome={chrome}
      title={tm(MOVE_TITLE[direction])}
      dirty="asks"
      onBack={leave.onBack}
      overlay={leave.overlay}
      primaryLabel={ask.asking ? tm('money.move.ask') : tm('money.move.save')}
      onPrimary={submit}
      primaryDisabled={missing !== null || blocked}
      primaryHint={cashMoveHint(move)}
      busy={runner.busy}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      testID={testID}
    >
      {move.fromDrawer === null ? null : (
        <Text style={styles.fromDrawer} testID={`${testID}.fromDrawer`}>
          {move.fromDrawer}
        </Text>
      )}
      {checked}
      {/* The fields below start a section of their own. */}
      <View style={styles.gap} />
      <Text style={styles.fieldLabel}>{tm('money.move.kind')}</Text>
      {/* The only kind this person may record is a fact, not a choice. */}
      {move.kindChoices.length === 1 ? (
        <Text style={styles.fact} testID={`${testID}.kind`}>
          {move.kindChoices[0]!.label}
        </Text>
      ) : (
        <SegmentedControl
          // Two words at most end a label at a large font: "Uang" / "masuk lain", never "lain" alone.
          options={move.kindChoices.map(({ value, label }) => ({
            value,
            label: label.replace(/(\S+ \S+) (\S+)$/, '$1\u00A0$2'),
          }))}
          value={kind}
          onChange={setKind}
          size="long"
          testID={`${testID}.kind`}
        />
      )}
      {move.receiptScans ? receiptBlock : null}
      {move.throughChoices.length === 0 ? null : (
        <View style={styles.gap}>
          <Text style={styles.fieldLabel}>{move.throughLabel}</Text>
          <SegmentedControl
            options={move.throughChoices}
            value={move.through}
            onChange={move.setThrough}
            testID={`${testID}.through`}
          />
          {move.throughNote === null ? null : (
            <Text style={styles.throughNote} testID={`${testID}.throughNote`}>
              {move.throughNote}
            </Text>
          )}
          {day}
        </View>
      )}
      <CostMonthsField months={move.months} testID={testID} />
      {categories.length === 0 ? null : (
        <View style={styles.gap}>
          <AskedPart asked={missing === 'money.move.hintCategory'}>
            <Text style={styles.fieldLabel}>{tm('money.move.category')}</Text>
            {/* The owner's list, then "Lainnya", which has no id: one row that scrolls, however long
              the list grows, so the amount stays in sight. */}
            <SegmentedControl
              options={categories.map((choice) => ({
                value: choice.id ?? OTHER_CATEGORY,
                label: choice.name,
              }))}
              value={category === undefined ? '' : (category ?? OTHER_CATEGORY)}
              onChange={(value) => setCategory(value === OTHER_CATEGORY ? null : value)}
              // The owner's list grows: one sideways row, the picked one scrolled into view.
              layout="scroll"
              size="compact"
              testID={`${testID}.category`}
            />
          </AskedPart>
        </View>
      )}
      {move.takers.length === 0 ? null : (
        <View style={styles.gap}>
          <AskedPart asked={missing === 'money.move.hintTakenBy'}>
            <Text style={styles.fieldLabel}>{tm('money.move.takenBy')}</Text>
            {/* The only technician is a fact, not a choice. */}
            {move.takers.length === 1 ? (
              <Text style={styles.fact} testID={`${testID}.takenBy`}>
                {move.takers[0]!.name}
              </Text>
            ) : (
              <SegmentedControl
                options={move.takers.map((one) => ({ value: one.id, label: one.name }))}
                value={move.takenBy ?? ''}
                onChange={move.setTaker}
                layout="scroll"
                size="compact"
                testID={`${testID}.takenBy`}
              />
            )}
          </AskedPart>
        </View>
      )}
      {move.bank.sources.length === 0 ? null : (
        <View style={styles.gap}>
          <AskedPart asked={missing === 'money.move.hintBankFrom'}>
            <Text style={styles.fieldLabel}>{tm('money.move.fromAccount')}</Text>
            <SegmentedControl
              options={move.bank.sources}
              value={move.bank.from ?? ''}
              onChange={move.bank.setFrom}
              testID={`${testID}.bankFrom`}
            />
          </AskedPart>
          <View style={styles.gap} />
          <AskedPart asked={missing === 'money.move.hintBankTo'}>
            <Text style={styles.fieldLabel}>{tm('money.move.bankTo')}</Text>
            <SegmentedControl
              options={move.bank.targets}
              value={move.bank.to ?? ''}
              onChange={move.bank.setTo}
              testID={`${testID}.bankTo`}
            />
          </AskedPart>
          {day}
          <View style={styles.gap} />
          <AmountField
            label={tm('money.move.bankFee')}
            digits={move.bank.feeDigits}
            onChange={move.bank.setFee}
            testID={`${testID}.bankFee`}
          />
          {move.leaves === null ? null : (
            <Text style={styles.hint} testID={`${testID}.leaves`}>
              {move.leaves}
            </Text>
          )}
          {note}
        </View>
      )}
      {kind === 'deposit' && banks.length > 0 ? (
        <View style={styles.gap}>
          <AskedPart asked={missing === 'money.move.hintAccount'}>
            <Text style={styles.fieldLabel}>{tm('money.move.account')}</Text>
            {/* The only bank account is a fact, not a choice. */}
            {banks.length === 1 ? (
              <Text style={styles.fact} testID={`${testID}.account`}>
                {banks[0]!.name}
              </Text>
            ) : (
              <SegmentedControl
                options={banks.map((row) => ({ value: row.id, label: row.name }))}
                value={depositAccount?.id ?? ''}
                onChange={(id) => setAccount(`account:${id}`)}
                testID={`${testID}.account`}
              />
            )}
          </AskedPart>
        </View>
      ) : null}
      {kind === 'transfer' ? (
        <View style={styles.gap}>
          <AskedPart asked={missing === 'money.move.hintTo'}>
            <Text style={styles.fieldLabel}>{tm('money.move.to')}</Text>
            {/* One other drawer is a fact, not a choice. */}
            {targets.length === 1 ? (
              <Text style={styles.fact} testID={`${testID}.target`}>
                {drawerLabel(targets[0]!)}
              </Text>
            ) : (
              <SegmentedControl
                options={targets.map((row) => ({ value: row.ref, label: drawerLabel(row) }))}
                value={to?.ref ?? ''}
                onChange={setAccount}
                testID={`${testID}.target`}
              />
            )}
          </AskedPart>
        </View>
      ) : null}
      {move.receiptScans ? null : receiptBlock}
    </FlowScreen>
  );
}

/** A receipt photo, hash-checked before it shows; `full` shows all of it, uncropped. */
export function ReceiptThumb({
  receipt,
  full = false,
  testID,
}: {
  readonly receipt: MediaRef;
  readonly full?: boolean | undefined;
  readonly testID: string;
}): React.JSX.Element {
  const runtime = useMoneyRuntime();
  const state = useThumbnailState(runtime.loadThumbnail, capturedThumbnailRef(receipt));
  return <ThumbnailView state={state} full={full} testID={testID} />;
}

// ── an owner settles a difference ──────────────────────────────────────────────────────────────

/** An owner settles one count's difference, so the book matches the drawer again. */
export function SettleCountStep({
  chrome,
  count,
  drawer,
  onDone,
  onCancel,
  testID = 'money.settle',
  onRegisterDiscardGuard,
}: StepProps & {
  readonly count: CashCountRow;
  /** Another drawer than this phone's, when the count is of one. */
  readonly drawer?: DrawerRow | undefined;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  const {
    runner,
    reason,
    setReason,
    live,
    drawerName,
    countedBy,
    shiftLine,
    hint,
    submit,
    opening,
    changed,
    title,
    save,
  } = useSettleCount(count, onDone, drawer);
  const sum = settleSum(live);
  const leave = useStepLeave(
    reason.trim() !== '',
    { chrome, onDone, onCancel, onRegisterDiscardGuard },
    testID,
  );

  return (
    <FlowScreen
      chrome={chrome}
      title={title}
      dirty="asks"
      onBack={leave.onBack}
      overlay={leave.overlay}
      primaryLabel={save}
      onPrimary={submit}
      primaryDisabled={hint !== null}
      primaryHint={hint ?? undefined}
      busy={runner.busy}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      testID={testID}
    >
      {/* Another drawer than this phone's leads, so the difference is settled on the right one. */}
      {drawerName === null ? null : (
        <Text style={styles.drawerName} testID={`${testID}.drawer`}>
          {drawerName}
        </Text>
      )}
      <Text style={styles.muted}>{countedBy}</Text>
      {shiftLine === null ? null : (
        <Text style={styles.muted} testID={`${testID}.shift`}>
          {shiftLine}
        </Text>
      )}
      <View style={styles.sum}>
        {sum.lines.map((line) => (
          <Line
            key={line.key}
            label={line.label}
            value={line.value}
            strong={line.strong}
            tone={line.tone}
            testID={line.key === 'difference' ? `${testID}.difference` : undefined}
          />
        ))}
        {sum.firstCount === null ? null : (
          <Text style={styles.firstCount} testID={`${testID}.firstCounted`}>
            {sum.firstCount}
          </Text>
        )}
      </View>
      {changed === null ? null : <Text style={styles.muted}>{changed}</Text>}
      {live.note === null || live.note === '' ? null : (
        <Text style={styles.muted} testID={`${testID}.note`}>
          {tm('money.settle.note', { note: live.note })}
        </Text>
      )}
      {opening ? (
        <Text style={styles.muted}>{tm('money.settle.openingHint')}</Text>
      ) : (
        <View style={styles.gap}>
          <TextInput
            label={tm('money.settle.reason')}
            value={reason}
            onChangeText={setReason}
            maxLength={MAX_REASON}
            testID={`${testID}.reason`}
          />
        </View>
      )}
    </FlowScreen>
  );
}

// ── a customer pays a debt ─────────────────────────────────────────────────────────────────────

/**
 * A customer pays (part of) what they still owe on a phone they already took home. The whole debt
 * is filled in; the counter lowers it when the customer pays only part.
 */
export function ReceiveDebtStep({
  chrome,
  balances,
  onDone,
  onPaid = onDone,
  onCancel,
  testID = 'money.receive',
  onRegisterDiscardGuard,
  onReduce,
}: StepProps & {
  /** One debt, or several of one customer paid together, oldest first. */
  readonly balances: readonly NamedBalance[];
  /** The payment landed, where what was recorded is shown next; else `onDone`. */
  readonly onPaid?: ((paid: MoneyDone) => void) | undefined;
  /** An owner lowers the bill instead (absent: not offered). */
  readonly onReduce?: (() => void) | undefined;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  const runtime = useMoneyRuntime();
  const { receipt, notice, runner, changeCheck, submit } = useReceiveDebt(balances, onPaid);
  const { entry, inputs } = receipt;
  const heading = debtsHeading(receipt.debts.length > 0 ? receipt.debts : balances);
  const leave = useStepLeave(
    receipt.dirty,
    { chrome, onDone, onCancel, onRegisterDiscardGuard },
    testID,
  );

  return (
    <FlowScreen
      chrome={chrome}
      title={tm('money.receive.title')}
      dirty="asks"
      onBack={leave.onBack}
      overlay={
        <>
          {leave.overlay}
          <ChangeCheckSheet check={changeCheck} testID={testID} />
        </>
      }
      primaryLabel={receiveLabel(entry.paid, receipt.lines)}
      onPrimary={submit}
      primaryDisabled={inputs === null}
      primaryHint={receipt.hint ?? undefined}
      busy={runner.busy}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      testID={testID}
    >
      {notice === null ? null : (
        <Banner variant="warning" message={notice} testID={`${testID}.changed`} />
      )}
      <Text style={styles.heading}>{heading.title}</Text>
      {heading.detail === null ? null : <Text style={styles.muted}>{heading.detail}</Text>}
      <View style={styles.sum}>
        <Line
          label={tm('money.receive.owed')}
          value={formatMoney(receipt.owed)}
          strong
          testID={`${testID}.owed`}
        />
      </View>
      <View style={styles.gap}>
        <AskedPart asked={receipt.hint !== null}>
          <PaymentLines
            lines={receipt.lines}
            entry={entry}
            partial
            accounts={receipt.accounts}
            deposit={receipt.deposit}
            cash={receipt.takesCash}
            onChange={receipt.setLines}
            newKey={receipt.newKey}
            testID={`${testID}.pay`}
          />
        </AskedPart>
      </View>
      {onReduce === undefined ||
      balances.length > 1 ||
      !runtime.hasPermission(MONEY_PERMISSION.refund) ? null : (
        <View style={[styles.gap, styles.textAction]}>
          <TextButton
            label={tm('money.reduce.action')}
            onPress={onReduce}
            testID={`${testID}.reduce`}
          />
        </View>
      )}
    </FlowScreen>
  );
}

// ── money back to a customer ───────────────────────────────────────────────────────────────────

/**
 * Money back to a customer, through a method they paid with. The counter gives back only an
 * overpayment; an owner any part of what was paid (refund.tsx).
 */
export function RefundStep({
  chrome,
  target,
  onDone,
  onCancel,
  onAsked,
  testID = 'money.refund',
  onRegisterDiscardGuard,
}: Omit<StepProps, 'onDone'> & {
  readonly target: MoneyTarget;
  /** With the amount given back. */
  readonly onDone: (amount: number, entryIds: readonly string[]) => void;
  /** Beyond a manager's limit an owner is asked instead, and this runs once asked. */
  readonly onAsked?: (() => void) | undefined;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  const form = useRefund(target, { onDone, onAsked });
  const { runner, submit } = form;
  const leave = useStepLeave(
    form.dirty,
    { chrome, onDone: onCancel, onCancel, onRegisterDiscardGuard },
    testID,
  );
  const amount = rupiah(form.digits);

  return (
    <FlowScreen
      chrome={chrome}
      title={tm(form.deposit ? 'money.refund.titleDeposit' : 'money.refund.title')}
      dirty="asks"
      onBack={leave.onBack}
      overlay={
        form.confirming === null ? (
          leave.overlay
        ) : (
          <ConfirmSheet
            title={form.confirming.title}
            message={form.confirming.message}
            confirmLabel={tm('money.refund.action')}
            tone="primary"
            onConfirm={form.confirm}
            cancelLabel={tm('money.refund.keep')}
            onCancel={form.keep}
            testID={`${testID}.confirm`}
          />
        )
      }
      primaryLabel={
        form.asking
          ? ta('approvals.action.ask')
          : amount !== null && amount > 0
            ? tm('money.refund.save', { amount: formatMoney(amount) })
            : tm('money.refund.saveEmpty')
      }
      onPrimary={submit}
      primaryDisabled={form.input === null && form.ask === null}
      primaryHint={refundHint(form) ?? undefined}
      busy={runner.busy}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      testID={testID}
    >
      <Text style={styles.heading}>{target.customer ?? target.document.label}</Text>
      {/* A deposit's label only repeats the title. */}
      {target.customer === null || form.deposit ? null : (
        <Text style={styles.muted}>{target.document.label}</Text>
      )}
      <View style={styles.sum}>
        {form.owner && !form.deposit ? (
          <Line
            label={tm('money.refund.paid')}
            value={formatMoney(form.paid)}
            testID={`${testID}.paid`}
          />
        ) : null}
        {form.credit > 0 ? (
          <Line
            label={tm(form.deposit ? 'money.refund.depositLeft' : 'money.refund.credit')}
            value={formatMoney(form.credit)}
            strong
            testID={`${testID}.credit`}
          />
        ) : null}
      </View>
      {form.ready && form.methods.length === 0 ? (
        <EmptyState title={tm('money.refund.nothing')} testID={`${testID}.nothing`} />
      ) : (
        <>
          <View style={styles.gap}>
            <AskedPart asked={form.problem === 'method'}>
              <Text style={styles.fieldLabel}>{tm('money.refund.method')}</Text>
              <SegmentedControl
                options={form.methods.map((method) => ({
                  value: method.account,
                  label: method.label,
                }))}
                value={form.account}
                onChange={form.setAccount}
                testID={`${testID}.method`}
              />
            </AskedPart>
          </View>
          <View style={styles.gap}>
            <AskedPart asked={form.problem === 'amount'}>
              <AmountField
                label={tm('money.refund.amount')}
                digits={form.digits}
                onChange={form.setDigits}
                errorMessage={refundAmountError(form)}
                testID={`${testID}.amount`}
              />
            </AskedPart>
            {refundLimitText(form) === null ? null : (
              <Text style={styles.muted} testID={`${testID}.limit`}>
                {refundLimitText(form)}
              </Text>
            )}
            {form.lowersBill > 0 ? (
              <Text style={styles.muted} testID={`${testID}.lowersBill`}>
                {tm('money.refund.lowersBill', { amount: formatMoney(form.lowersBill) })}
              </Text>
            ) : null}
          </View>
          {form.account === CASH_ACCOUNT || form.account === '' ? null : (
            <View style={styles.gap}>
              <TextInput
                label={tm('money.refund.reference')}
                value={form.reference}
                onChangeText={form.setReference}
                maxLength={MAX_REFERENCE}
                autoCorrect={false}
                autoCapitalize="characters"
                testID={`${testID}.reference`}
              />
            </View>
          )}
          <View style={styles.gap}>
            <AskedPart asked={form.problem === 'reason'}>
              <TextInput
                label={tm('money.refund.reason')}
                value={form.reason}
                onChangeText={form.setReason}
                maxLength={MAX_REASON}
                testID={`${testID}.reason`}
              />
            </AskedPart>
          </View>
        </>
      )}
    </FlowScreen>
  );
}

// ── an owner lowers a bill ─────────────────────────────────────────────────────────────────────

/** An owner takes (part of) what a customer owes off a bill already charged. */
export function ReduceChargeStep({
  chrome,
  target,
  suggested,
  onDone,
  onCancel,
  onAsked,
  testID = 'money.reduce',
  onRegisterDiscardGuard,
}: StepProps & {
  readonly target: MoneyTarget;
  /** What to fill in instead of the whole debt. */
  readonly suggested?: number | undefined;
  /** Beyond a manager's limit an owner is asked instead, and this runs once asked. */
  readonly onAsked?: (() => void) | undefined;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  const form = useReduceCharge(target, { onDone, onAsked }, suggested);
  const { runner, submit } = form;
  const leave = useStepLeave(
    form.dirty,
    { chrome, onDone, onCancel, onRegisterDiscardGuard },
    testID,
  );
  const amount = rupiah(form.digits);

  return (
    <FlowScreen
      chrome={chrome}
      title={tm('money.reduce.title')}
      dirty="asks"
      onBack={leave.onBack}
      overlay={leave.overlay}
      primaryLabel={
        form.asking
          ? ta('approvals.action.ask')
          : amount !== null && amount > 0
            ? tm('money.reduce.save', { amount: formatMoney(amount) })
            : tm('money.reduce.saveEmpty')
      }
      onPrimary={submit}
      primaryDisabled={form.input === null && form.ask === null}
      primaryHint={reduceHint(form) ?? undefined}
      busy={runner.busy}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      testID={testID}
    >
      <Text style={styles.heading}>{target.customer ?? target.document.label}</Text>
      {target.customer === null ? null : <Text style={styles.muted}>{target.document.label}</Text>}
      <View style={styles.sum}>
        <Line
          label={tm('money.reduce.owed')}
          value={formatMoney(Math.max(0, form.owed))}
          testID={`${testID}.owed`}
        />
      </View>
      <View style={styles.gap}>
        <AmountField
          label={tm('money.reduce.amount')}
          digits={form.digits}
          onChange={form.setDigits}
          errorMessage={reduceAmountError(form)}
          testID={`${testID}.amount`}
        />
        {reduceLimitText(form) === null ? null : (
          <Text style={styles.muted} testID={`${testID}.limit`}>
            {reduceLimitText(form)}
          </Text>
        )}
      </View>
      <View style={styles.sum}>
        <Line
          label={tm('money.reduce.after')}
          value={formatMoney(Math.max(0, form.after))}
          strong
          testID={`${testID}.after`}
        />
        {form.after < 0 && form.problem !== 'tooMuch' ? (
          <Text style={styles.muted} testID={`${testID}.becomesCredit`}>
            {tm('money.reduce.becomesCredit', { amount: formatMoney(-form.after) })}
          </Text>
        ) : null}
      </View>
      <View style={styles.gap}>
        <TextInput
          label={tm('money.reduce.reason')}
          value={form.reason}
          onChangeText={form.setReason}
          maxLength={MAX_REASON}
          testID={`${testID}.reason`}
        />
      </View>
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  gap: { marginTop: space.lg },
  cartsLeft: { marginBottom: space.lg },
  textAction: { alignItems: 'flex-start', marginLeft: -space.sm },
  sum: { marginTop: space.lg, gap: space.sm },
  kept: { ...type.bodySm, color: color.textMuted, flex: 1 },
  // The saved time wraps beside the link, which keeps the end, under the figure it redoes.
  keptRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: space.md,
  },
  // When the amount does not fit beside its label (a large font, "Kurang Rp 199.000"), it moves
  // under the label, still at the right edge.
  line: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    columnGap: space.md,
  },
  lineLabel: { ...type.bodySm, color: color.textMuted, flexShrink: 1 },
  lineLabelStrong: { ...type.bodyBold, color: color.text, flexShrink: 1 },
  // The amount never wraps: "Rp" and its figure stay on one line, the label wraps instead.
  lineValue: { ...type.bodySm, color: color.text, ...numeric, flexShrink: 0, marginLeft: 'auto' },
  lineValueStrong: {
    ...type.heading,
    color: color.text,
    ...numeric,
    flexShrink: 0,
    marginLeft: 'auto',
  },
  danger: { color: color.danger },
  success: { color: color.success },
  lineValueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    flexShrink: 0,
    marginLeft: 'auto',
  },
  // A recount's first figure, apart from the sum under a hairline.
  firstCount: {
    ...type.bodySm,
    color: color.textMuted,
    marginTop: space.xs,
    paddingTop: space.sm,
    borderTopWidth: border.hairline,
    borderTopColor: color.border,
  },
  fieldLabel: { ...type.caption, color: color.textMuted, marginBottom: space.sm },
  hint: { ...type.caption, color: color.textMuted, marginTop: space.sm },
  receiptSide: { flexShrink: 1, gap: space.xs },
  receiptHint: { ...type.caption, color: color.textMuted },
  spend: { marginTop: space.sm },
  receiptWarning: { ...type.caption, fontWeight: '600', color: color.warning },
  shiftHint: { ...type.body, color: color.text, marginBottom: space.lg },
  fromDrawer: { ...type.bodyBold, color: color.text, marginBottom: space.lg },
  throughNote: { ...type.bodySm, color: color.textMuted, marginTop: space.sm },
  fact: { ...type.body, color: color.text },
  muted: { ...type.bodySm, color: color.textMuted, marginTop: space.sm },
  drawerName: { ...type.body, color: color.text, marginTop: space.sm },
  heading: { ...type.heading, color: color.text },
});
