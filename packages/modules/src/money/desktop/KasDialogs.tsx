// The tasks the Kas page opens on the counter PC, each a dialog over it: Tutup kas, cash out of or
// into the drawer, an owner settling a counted difference, a customer paying a debt, money going
// back to a customer, an owner lowering a bill and an owner cancelling a payment. The rules are the phone's (kas.ts and the commands); only the layout differs.
import { DayField } from '../../screen-kit/desktop/day-field.js';
import { SpendWarningNote } from './SpendWarningNote.js';
import { useReceiveDebt, type MoneyDone } from '../receive-debt.js';
import { useVoidPayment } from '../void-ask.js';
import { cardsWaiting, useCardMachines } from '../card-settlement-form.js';
import { useCashCount, useCashMove, type CostPrefill, useSettleCount } from '../cash-forms.js';
import { cashMoveHint } from '../cash-out.js';
import { formatMoney, formatTime, t } from '@bolusi/i18n';
import type { MediaRef } from '@bolusi/schemas';
import { Banner, Button, CaptureTile, ConfirmDialog, Segmented, TextField } from '@bolusi/ui-web';
import { TriangleAlert } from 'lucide-react';
import { useState } from 'react';

import {
  CASH_ACCOUNT,
  FROM_BANK,
  MAX_REASON,
  OTHER_CATEGORY,
  MAX_REFERENCE,
  MONEY_PERMISSION,
} from '../constants.js';
import { drawerLabel, useStoreDrawers } from '../drawers.js';
import { tm } from '../i18n.js';
import { ta } from '../../approvals/i18n.js';
import {
  COUNT_OUTCOME,
  OUTCOME_TONE,
  differenceLine,
  differenceTone,
  settleSum,
  type NamedBalance,
  receiveLabel,
  recordFacts,
} from '../kas.js';
import { useMoneyCategories } from '../category-settings.js';
import { rupiah } from '../payment-entry.js';
import type { CashCountRow, DrawerRow, MoneyEntryRow, PaymentAccountRow } from '../queries.js';
import { canSimulateQris } from '../qris.js';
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
import { debtsHeading, targetOf, type MoneyTarget } from '../kas.js';
import { useMoneyRuntime } from '../runtime.js';
import { capturedThumbnailRef, useThumbnailState } from '../../screen-kit/index.js';

import { AmountField, AmountLine, MoneyDialog } from './parts.js';
import { ChangeCheckDialog, PaymentLines } from './PaymentLines.js';
import { QrisDialog } from './QrisDialog.js';

export interface TaskProps {
  /** The task landed. */
  readonly onDone: () => void;
  readonly onClose: () => void;
}

export function ReasonField({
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
      maxLength={MAX_REASON}
      autoComplete="off"
      data-testid={testId}
    />
  );
}

// ── Tutup kas ──────────────────────────────────────────────────────────────────────────────────

/** Count the drawer; the difference shows before saving and is kept for an owner to settle. */
export function CountCashDialog({
  onDone,
  onClose,
  now,
  cartsLeft = 0,
  onOpenSell,
  onOpenCards,
}: TaskProps & {
  /** The page's clock: a check left open today is taken up again. */
  readonly now: () => number;
  /** Carts still at Jual on this PC (sales' `cartsLeft`): a sale there is not in the drawer yet. */
  readonly cartsLeft?: number | undefined;
  /** Opens Jual, where the carts are; absent where this place cannot. */
  readonly onOpenSell?: (() => void) | undefined;
  /** Opens Settlement EDC, said here while card payments wait for it and nothing is typed. */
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
    noteMissing,
    submit,
    dirty,
    recount,
    drawerLine,
    overtaken,
  } = useCashCount(onDone, now);
  const testId = 'money.desk.count';
  const cards = cardsWaiting(useCardMachines());

  return (
    <MoneyDialog
      title={tm('money.kas.count')}
      description={drawerLine ?? undefined}
      runner={runner}
      // A check saved at Cek is on record: leaving loses only what was typed after it.
      dirty={dirty}
      onClose={onClose}
      submitLabel={tm(view.next === 'check' ? 'money.count.check' : 'money.count.save')}
      onSubmit={submit}
      submitDisabled={amount === null || noteMissing}
      hint={
        noteMissing
          ? tm(view.mayRecount ? 'money.count.recountOrReason' : 'money.count.reasonHint')
          : undefined
      }
      secondary={
        view.mayRecount
          ? {
              label: tm('money.count.recount'),
              onClick: recount,
              // Counting again needs no reason: the reason is for the count that is saved.
              disabled: false,
              testId: `${testId}.recount`,
            }
          : undefined
      }
      testId={testId}
    >
      {overtaken === null ? null : <Banner tone="info" message={overtaken} className="mb-1" />}
      {cartsLeft > 0 ? (
        <Banner
          tone="warning"
          message={tm('money.count.cartsLeft', { count: cartsLeft })}
          action={
            onOpenSell === undefined ? undefined : (
              <Button
                label={tm('money.count.openSell')}
                size="sm"
                variant="secondary"
                onClick={onOpenSell}
                data-testid={`${testId}.openSell`}
              />
            )
          }
          className="mb-1"
        />
      ) : null}
      {cards > 0 && !dirty && onOpenCards !== undefined ? (
        <Banner
          tone="warning"
          message={tm('money.card.beforeCount', { count: cards })}
          action={
            <Button
              label={tm('money.card.title')}
              size="sm"
              variant="secondary"
              onClick={onOpenCards}
              data-testid={`${testId}.openCards`}
            />
          }
          className="mb-1"
        />
      ) : null}
      {view.locked && amount !== null ? (
        <div className="flex flex-col gap-1">
          <AmountLine
            label={tm('money.count.counted')}
            value={formatMoney(amount)}
            strong
            testId={`${testId}.countedValue`}
          />
          {/* Saved when it was checked: the figure stays as it was counted then. */}
          {view.keptAt === null ? null : (
            <p className="text-small text-text-muted" data-testid={`${testId}.keptAt`}>
              {tm(view.mayRecount ? 'money.count.keptAtOpen' : 'money.count.keptAt', {
                time: formatTime(view.keptAt),
              })}
            </p>
          )}
        </div>
      ) : (
        <AmountField
          label={tm('money.count.counted')}
          digits={form.counted}
          onChange={(counted) => setForm({ ...form, counted })}
          testId={`${testId}.counted`}
        />
      )}
      {view.outcome === null ? null : (
        <div className="flex flex-col gap-2 rounded-sm bg-surface-alt p-3">
          <AmountLine
            label={tm('money.count.outcome')}
            value={tm(COUNT_OUTCOME[view.outcome])}
            tone={OUTCOME_TONE[view.outcome]}
            strong
            testId={`${testId}.outcome`}
          />
        </div>
      )}
      {view.expected === null ? null : (
        <div className="flex flex-col gap-2 rounded-sm bg-surface-alt p-3">
          <AmountLine
            label={tm('money.kas.expected')}
            value={formatMoney(view.expected)}
            testId={`${testId}.expected`}
          />
          {view.difference === null ? null : (
            <AmountLine
              {...differenceLine(view.difference, view.opening)}
              tone={differenceTone(view.difference)}
              strong
              testId={`${testId}.difference`}
            />
          )}
        </div>
      )}
      <ReasonField
        label={tm(view.noteRequired ? 'money.count.reason' : 'money.count.note')}
        value={note}
        onChange={setNote}
        testId={`${testId}.note`}
      />
    </MoneyDialog>
  );
}

// ── cash out or in ─────────────────────────────────────────────────────────────────────────────

/** Cash taken out of the drawer or put in, with a reason; a bank deposit names its account. */
export function MoveCashDialog({
  onDone,
  onClose,
  prefill,
}: TaskProps & {
  /** A store cost filled in by Tanya AI, to check and save. */
  readonly prefill?: CostPrefill | null | undefined;
}): React.JSX.Element {
  const move = useCashMove(onDone, prefill);
  const { runner, kind, setKind, setAccount, digits, setDigits } = move;
  const { reason, setReason, banks, depositAccount, missing, submit } = move;
  const { targets, to, categories, category, setCategory, ask, blocked } = move;
  const testId = 'money.desk.move';

  const day =
    move.day === null ? null : (
      <DayField
        label={tm('money.late.day')}
        value={move.day.value}
        onChange={move.day.set}
        now={move.day.now}
        min={move.day.min}
        max={move.day.now}
        testId={`${testId}.day`}
      />
    );

  // What the person checks leads, above the kinds and the long category list, so the amount and
  // what the limit says of it are in view at 1024 x 520. A store cost's receipt sits beside the two.
  const checked = (
    <div
      className={
        move.needsReceipt ? 'grid grid-cols-[1fr_9rem] items-start gap-3' : 'grid grid-cols-2 gap-3'
      }
    >
      <div className={move.needsReceipt ? 'flex min-w-0 flex-col gap-3' : 'contents'}>
        <div className="flex flex-col gap-1">
          <AmountField
            label={tm('money.pay.amount')}
            digits={digits}
            onChange={setDigits}
            testId={`${testId}.amount`}
          />
          {/* The receipt's own total, where it differs from the amount or was read unclearly. */}
          {move.amountNote === null ? null : (
            <p
              className="text-small font-semibold text-warning"
              data-testid={`${testId}.amountNote`}
            >
              {move.amountNote}
            </p>
          )}
        </div>
        <ReasonField
          label={move.reasonLabel}
          value={reason}
          onChange={setReason}
          testId={`${testId}.reason`}
        />
        {/* Above the limit, across the two: who decides and what comes after. */}
        {ask.asking ? (
          <p
            className="col-span-2 text-small font-semibold text-warning"
            data-testid={`${testId}.askHint`}
          >
            {cashMoveHint(move)}
          </p>
        ) : null}
      </div>
      {move.needsReceipt ? (
        <div className="flex flex-col gap-1">
          <ReceiptTile
            receipt={move.receipt}
            onCapture={move.takeReceipt}
            testId={`${testId}.receipt`}
          />
          {move.receiptNote === null ? null : (
            <p
              className={
                move.receiptNote.warning
                  ? 'text-small font-semibold text-warning'
                  : 'text-small text-text-muted'
              }
              data-testid={`${testId}.receiptNote`}
            >
              {move.receiptNote.text}
            </p>
          )}
          {/* Once a receipt is read, what it said takes the hint's place. */}
          {move.receiptScans && move.receipt !== null ? null : (
            <p className="text-small text-text-muted">{move.receiptHint}</p>
          )}
        </div>
      ) : null}
    </div>
  );

  return (
    <MoneyDialog
      title={tm('money.kas.move')}
      description={move.fromDrawer ?? undefined}
      runner={runner}
      dirty={move.dirty}
      onClose={onClose}
      submitLabel={ask.asking ? tm('money.move.ask') : tm('money.move.save')}
      onSubmit={submit}
      submitDisabled={missing !== null || blocked}
      // Above the limit the hint sits under the amount instead.
      hint={ask.asking ? null : (cashMoveHint(move) ?? null)}
      size="md"
      testId={testId}
    >
      {kind === FROM_BANK ? null : checked}
      {move.spendWarning === null ? null : (
        <SpendWarningNote warning={move.spendWarning} testId={`${testId}.spend`} />
      )}
      <div className="flex flex-col gap-2">
        <span className="text-small font-semibold text-text">{tm('money.move.kind')}</span>
        <Segmented
          label={tm('money.move.kind')}
          options={move.kindChoices}
          value={kind}
          onChange={setKind}
          testId={`${testId}.kind`}
        />
      </div>
      {move.throughChoices.length === 0 ? null : (
        <div className="flex flex-col gap-2">
          <span className="text-small font-semibold text-text">{move.throughLabel}</span>
          <Segmented
            label={move.throughLabel}
            options={move.throughChoices}
            value={move.through}
            onChange={move.setThrough}
            testId={`${testId}.through`}
          />
          {move.throughNote === null ? null : (
            <span className="text-small text-text-muted" data-testid={`${testId}.throughNote`}>
              {move.throughNote}
            </span>
          )}
          {day}
        </div>
      )}
      {move.months === null ? null : (
        <div className="flex flex-col gap-2">
          <span className="text-small font-semibold text-text">{tm('money.costMonths.label')}</span>
          {move.months.lengths.length === 0 ? null : (
            <Segmented
              label={tm('money.costMonths.label')}
              options={move.months.lengths}
              value={move.months.length}
              onChange={move.months.setLength}
              testId={`${testId}.months`}
            />
          )}
          {move.months.starts.length === 0 ? null : (
            <div className="mt-2 flex flex-col gap-2">
              <span className="text-small font-semibold text-text">
                {tm('money.costMonths.start')}
              </span>
              <Segmented
                label={tm('money.costMonths.start')}
                options={move.months.starts}
                value={move.months.start}
                onChange={move.months.setStart}
                testId={`${testId}.monthsFrom`}
              />
            </div>
          )}
          {move.months.note === null ? null : (
            <span
              className="tabular text-small text-text-muted"
              data-testid={`${testId}.monthsNote`}
            >
              {move.months.note}
            </span>
          )}
        </div>
      )}
      {categories.length === 0 ? null : (
        <div className="flex flex-col gap-2">
          <span className="text-small font-semibold text-text">{tm('money.move.category')}</span>
          <Segmented
            label={tm('money.move.category')}
            options={categories.map((choice) => ({
              value: choice.id ?? OTHER_CATEGORY,
              label: choice.name,
            }))}
            value={category === undefined ? null : (category ?? OTHER_CATEGORY)}
            onChange={(id) => setCategory(id === OTHER_CATEGORY ? null : id)}
            testId={`${testId}.category`}
          />
        </div>
      )}
      {move.bank.sources.length === 0 ? null : (
        <>
          <div className="flex flex-col gap-2" ref={intoView}>
            <span className="text-small font-semibold text-text">
              {tm('money.move.fromAccount')}
            </span>
            <Segmented
              label={tm('money.move.fromAccount')}
              options={move.bank.sources}
              value={move.bank.from}
              onChange={move.bank.setFrom}
              testId={`${testId}.bankFrom`}
            />
          </div>
          <div className="flex flex-col gap-2">
            <span className="text-small font-semibold text-text">{tm('money.move.bankTo')}</span>
            <Segmented
              label={tm('money.move.bankTo')}
              options={move.bank.targets}
              value={move.bank.to}
              onChange={move.bank.setTo}
              testId={`${testId}.bankTo`}
            />
            {day}
          </div>
          {/* Beside where it goes, so the amount and what is still missing are in view together. */}
          {checked}
          <AmountField
            label={tm('money.move.bankFee')}
            digits={move.bank.feeDigits}
            onChange={move.bank.setFee}
            testId={`${testId}.bankFee`}
          />
        </>
      )}
      {kind === 'deposit' && banks.length > 0 ? (
        <div className="flex flex-col gap-2">
          <span className="text-small font-semibold text-text">{tm('money.move.account')}</span>
          {/* The only bank account is a fact, not a choice. */}
          {banks.length === 1 ? (
            <span className="text-body text-text" data-testid={`${testId}.account`}>
              {banks[0]!.name}
            </span>
          ) : (
            <Segmented
              label={tm('money.move.account')}
              options={banks.map((row) => ({ value: row.id, label: row.name }))}
              value={depositAccount?.id ?? null}
              onChange={(id) => setAccount(`account:${id}`)}
              testId={`${testId}.account`}
            />
          )}
        </div>
      ) : null}
      {kind === 'transfer' ? (
        <div className="flex flex-col gap-2">
          <span className="text-small font-semibold text-text">{tm('money.move.to')}</span>
          {/* One other drawer is a fact, not a choice. */}
          {targets.length === 1 ? (
            <span className="text-body text-text" data-testid={`${testId}.targets`}>
              {drawerLabel(targets[0]!)}
            </span>
          ) : (
            <Segmented
              label={tm('money.move.to')}
              options={targets.map((row) => ({ value: row.ref, label: drawerLabel(row) }))}
              value={to?.ref ?? null}
              onChange={setAccount}
              testId={`${testId}.target`}
            />
          )}
        </div>
      ) : null}
    </MoneyDialog>
  );
}

/** A receipt or slip: a place to photograph it, or the photo taken, hash-checked. */
export function ReceiptTile({
  label = tm('money.move.receipt'),
  take = tm('money.move.receiptTake'),
  receipt,
  onCapture,
  testId,
}: {
  readonly label?: string | undefined;
  /** The tile's words while nothing is taken yet. */
  readonly take?: string | undefined;
  readonly receipt: MediaRef | null;
  readonly onCapture: () => void;
  readonly testId: string;
}): React.JSX.Element {
  const runtime = useMoneyRuntime();
  const state = useThumbnailState(
    runtime.loadThumbnail,
    receipt === null ? null : capturedThumbnailRef(receipt),
  );
  return (
    <CaptureTile
      label={label}
      actionLabel={receipt === null ? take : tm('money.move.receiptRetake')}
      state={receipt === null ? null : state}
      labels={{
        unavailable: tm('money.move.photoUnavailable'),
        mismatch: tm('money.move.photoMismatch'),
      }}
      onCapture={onCapture}
      testId={testId}
    />
  );
}

// ── an owner settles a difference ──────────────────────────────────────────────────────────────

export function SettleCountDialog({
  count,
  drawer,
  onDone,
  onClose,
}: TaskProps & {
  readonly count: CashCountRow;
  /** Another drawer than this PC's, when the count is of one. */
  readonly drawer?: DrawerRow | undefined;
}): React.JSX.Element {
  const {
    runner,
    reason,
    setReason,
    live,
    drawerName,
    countedBy,
    hint,
    submit,
    opening,
    title,
    save,
  } = useSettleCount(count, onDone, drawer);
  const sum = settleSum(live);
  const testId = 'money.desk.settle';

  return (
    <MoneyDialog
      title={title}
      description={countedBy}
      runner={runner}
      dirty={reason.trim() !== ''}
      onClose={onClose}
      submitLabel={save}
      onSubmit={submit}
      submitDisabled={hint !== null}
      hint={hint}
      testId={testId}
    >
      {/* Another drawer than this PC's leads, so the difference is settled on the right one. */}
      {drawerName === null ? null : (
        <p className="text-body text-text" data-testid={`${testId}.drawer`}>
          {drawerName}
        </p>
      )}
      <div className="flex flex-col gap-2 rounded-sm bg-surface-alt p-3">
        {sum.lines.map((line) => (
          <AmountLine
            key={line.key}
            label={line.label}
            value={line.value}
            tone={line.tone}
            strong={line.strong}
            testId={line.key === 'difference' ? `${testId}.difference` : undefined}
          />
        ))}
        {/* A recount's first figure, apart from the sum under a hairline. */}
        {sum.firstCount === null ? null : (
          <p
            className="border-t border-border pt-2 text-small text-text-muted"
            data-testid={`${testId}.firstCounted`}
          >
            {sum.firstCount}
          </p>
        )}
      </div>
      {live.note === null || live.note === '' ? null : (
        <p className="break-words text-body text-text-muted">
          {tm('money.settle.note', { note: live.note })}
        </p>
      )}
      {opening ? (
        <p className="text-body text-text-muted">{tm('money.settle.openingHint')}</p>
      ) : (
        <ReasonField
          label={tm('money.settle.reason')}
          value={reason}
          onChange={setReason}
          testId={`${testId}.reason`}
        />
      )}
    </MoneyDialog>
  );
}

// ── a customer pays a debt ─────────────────────────────────────────────────────────────────────

/** The whole debt is filled in; the counter lowers it when the customer pays only part. */
export function ReceiveDebtDialog({
  balances,
  onDone,
  onPaid = onDone,
  onAsked,
  onClose,
}: TaskProps & {
  /** One debt, or several of one customer paid together, oldest first. */
  readonly balances: readonly NamedBalance[];
  /** The payment landed, where what was recorded is shown next; else `onDone`. */
  readonly onPaid?: ((paid: MoneyDone) => void) | undefined;
  /** Lowering the bill beyond a manager's limit asked an owner instead. */
  readonly onAsked?: (() => void) | undefined;
}): React.JSX.Element {
  const runtime = useMoneyRuntime();
  const { receipt, notice, runner, changeCheck, submit } = useReceiveDebt(balances, onPaid);
  const { entry, inputs, qris } = receipt;
  const balance = balances[0]!;
  const heading = debtsHeading(receipt.debts.length > 0 ? receipt.debts : balances);
  // An owner lowers the bill over this dialog, so what was typed here waits underneath.
  const [reducing, setReducing] = useState(false);
  const testId = 'money.desk.receive';

  return (
    <>
      <MoneyDialog
        title={tm('money.receive.title')}
        description={[heading.title, heading.detail].filter(Boolean).join(' · ')}
        runner={runner}
        dirty={receipt.dirty && !receipt.paidByQr}
        onClose={onClose}
        submitLabel={
          receipt.paidByQr ? tm('money.qris.done') : receiveLabel(entry.paid, receipt.lines)
        }
        onSubmit={submit}
        submitDisabled={!receipt.paidByQr && inputs === null}
        hint={receipt.hint}
        size="md"
        testId={testId}
      >
        {notice === null ? null : (
          <div data-testid={`${testId}.changed`}>
            <Banner tone="warning" message={notice} />
          </div>
        )}
        <div className="rounded-sm bg-surface-alt p-3">
          <AmountLine
            label={tm('money.receive.owed')}
            value={formatMoney(receipt.owed)}
            strong
            testId={`${testId}.owed`}
          />
        </div>
        <PaymentLines
          lines={receipt.lines}
          entry={entry}
          partial
          accounts={receipt.accounts}
          deposit={receipt.deposit}
          onChange={receipt.setLines}
          newKey={receipt.newKey}
          qris={qris}
          testId={`${testId}.pay`}
        />
        {balances.length === 1 && runtime.hasPermission(MONEY_PERMISSION.refund) ? (
          <Button
            label={tm('money.reduce.action')}
            variant="text"
            size="sm"
            className="-ml-2 self-start"
            onClick={() => setReducing(true)}
            data-testid={`${testId}.reduce`}
          />
        ) : null}
      </MoneyDialog>
      <ChangeCheckDialog check={changeCheck} testId={testId} />
      {reducing ? (
        <ReduceChargeDialog
          target={targetOf(balance)}
          // The bill it was paying changed: the board shows what is owed now.
          onDone={onDone}
          onAsked={onAsked}
          onClose={() => setReducing(false)}
        />
      ) : null}
      {qris.open !== null && runtime.qris !== undefined ? (
        <QrisDialog
          open={qris.open}
          port={runtime.qris}
          canSimulate={canSimulateQris(runtime.hasPermission)}
          onPaid={qris.paid}
          onRenew={qris.renew}
          onTakeByHand={qris.takeByHand}
          onCancel={qris.cancelOpen}
          onClose={qris.close}
          testId={`${testId}.qris`}
        />
      ) : null}
    </>
  );
}

// ── money back to a customer ───────────────────────────────────────────────────────────────────

function targetText(target: MoneyTarget): string {
  return [target.customer, target.document.label].filter(Boolean).join(' · ');
}

/**
 * Money back to a customer, through a method they paid with. The counter gives back only an
 * overpayment; an owner any part of what was paid (refund.tsx).
 */
export function RefundDialog({
  target,
  onDone,
  onAsked,
  onClose,
}: Omit<TaskProps, 'onDone'> & {
  readonly target: MoneyTarget;
  /** With the amount given back. */
  readonly onDone: (amount: number, entryIds: readonly string[]) => void;
  /** Beyond a manager's limit an owner is asked instead, and this runs once asked. */
  readonly onAsked?: (() => void) | undefined;
}): React.JSX.Element {
  const form = useRefund(target, { onDone, onAsked });
  const { runner, submit } = form;
  const amount = rupiah(form.digits);
  const testId = 'money.desk.refund';
  const nothing = form.ready && form.methods.length === 0;

  return (
    <MoneyDialog
      title={tm(form.deposit ? 'money.refund.titleDeposit' : 'money.refund.title')}
      description={form.deposit ? (target.customer ?? '') : targetText(target)}
      runner={runner}
      dirty={form.dirty}
      onClose={onClose}
      submitLabel={
        form.asking
          ? ta('approvals.action.ask')
          : amount !== null && amount > 0
            ? tm('money.refund.save', { amount: formatMoney(amount) })
            : tm('money.refund.saveEmpty')
      }
      onSubmit={submit}
      submitDisabled={form.input === null && form.ask === null}
      hint={refundHint(form)}
      size="md"
      testId={testId}
    >
      {form.confirming === null ? null : (
        <ConfirmDialog
          open
          title={form.confirming.title}
          message={form.confirming.message}
          confirmLabel={tm('money.refund.action')}
          cancelLabel={tm('money.refund.keep')}
          closeLabel={t('core.action.close')}
          onConfirm={form.confirm}
          onCancel={form.keep}
          testId={`${testId}.confirm`}
        />
      )}
      {(form.owner && !form.deposit) || form.credit > 0 ? (
        <div className="flex flex-col gap-2 rounded-sm bg-surface-alt p-3">
          {form.owner && !form.deposit ? (
            <AmountLine
              label={tm('money.refund.paid')}
              value={formatMoney(form.paid)}
              testId={`${testId}.paid`}
            />
          ) : null}
          {form.credit > 0 ? (
            <AmountLine
              label={tm(form.deposit ? 'money.refund.depositLeft' : 'money.refund.credit')}
              value={formatMoney(form.credit)}
              strong
              testId={`${testId}.credit`}
            />
          ) : null}
        </div>
      ) : null}
      {nothing ? (
        <p className="text-body text-text-muted" data-testid={`${testId}.nothing`}>
          {tm('money.refund.nothing')}
        </p>
      ) : (
        <>
          <div className="flex flex-col gap-2">
            <span className="text-small font-semibold text-text">{tm('money.refund.method')}</span>
            <Segmented
              label={tm('money.refund.method')}
              options={form.methods.map((method) => ({
                value: method.account,
                label: method.label,
              }))}
              value={form.account}
              onChange={form.setAccount}
              testId={`${testId}.method`}
            />
          </div>
          <div className="grid grid-cols-2 items-start gap-3">
            <AmountField
              label={tm('money.refund.amount')}
              digits={form.digits}
              onChange={form.setDigits}
              error={refundAmountError(form)}
              testId={`${testId}.amount`}
            />
            {form.account === CASH_ACCOUNT || form.account === '' ? null : (
              <TextField
                label={tm('money.refund.reference')}
                value={form.reference}
                onChange={(event) => form.setReference(event.target.value)}
                maxLength={MAX_REFERENCE}
                autoComplete="off"
                data-testid={`${testId}.reference`}
              />
            )}
          </div>
          {refundLimitText(form) === null ? null : (
            <p className="text-small text-text-muted" data-testid={`${testId}.limit`}>
              {refundLimitText(form)}
            </p>
          )}
          {form.lowersBill > 0 ? (
            <p className="text-body text-text-muted" data-testid={`${testId}.lowersBill`}>
              {tm('money.refund.lowersBill', { amount: formatMoney(form.lowersBill) })}
            </p>
          ) : null}
          <ReasonField
            label={tm('money.refund.reason')}
            value={form.reason}
            onChange={form.setReason}
            testId={`${testId}.reason`}
          />
        </>
      )}
    </MoneyDialog>
  );
}

// ── an owner lowers a bill ─────────────────────────────────────────────────────────────────────

/** An owner takes (part of) what a customer owes off a bill already charged. */
export function ReduceChargeDialog({
  target,
  suggested,
  onDone,
  onAsked,
  onClose,
}: TaskProps & {
  readonly target: MoneyTarget;
  /** What to fill in instead of the whole debt. */
  readonly suggested?: number | undefined;
  /** Beyond a manager's limit an owner is asked instead, and this runs once asked. */
  readonly onAsked?: (() => void) | undefined;
}): React.JSX.Element {
  const form = useReduceCharge(target, { onDone, onAsked }, suggested);
  const { runner, submit } = form;
  const amount = rupiah(form.digits);
  const testId = 'money.desk.reduce';

  return (
    <MoneyDialog
      title={tm('money.reduce.title')}
      description={targetText(target)}
      runner={runner}
      dirty={form.dirty}
      onClose={onClose}
      submitLabel={
        form.asking
          ? ta('approvals.action.ask')
          : amount !== null && amount > 0
            ? tm('money.reduce.save', { amount: formatMoney(amount) })
            : tm('money.reduce.saveEmpty')
      }
      onSubmit={submit}
      submitDisabled={form.input === null && form.ask === null}
      hint={reduceHint(form)}
      testId={testId}
    >
      <AmountField
        label={tm('money.reduce.amount')}
        digits={form.digits}
        onChange={form.setDigits}
        error={reduceAmountError(form)}
        testId={`${testId}.amount`}
      />
      {reduceLimitText(form) === null ? null : (
        <p className="text-small text-text-muted" data-testid={`${testId}.limit`}>
          {reduceLimitText(form)}
        </p>
      )}
      <div className="flex flex-col gap-2 rounded-sm bg-surface-alt p-3">
        <AmountLine
          label={tm('money.reduce.owed')}
          value={formatMoney(Math.max(0, form.owed))}
          testId={`${testId}.owed`}
        />
        <AmountLine
          label={tm('money.reduce.after')}
          value={formatMoney(Math.max(0, form.after))}
          strong
          testId={`${testId}.after`}
        />
      </div>
      {form.after < 0 && form.problem !== 'tooMuch' ? (
        <p className="text-body text-text-muted" data-testid={`${testId}.becomesCredit`}>
          {tm('money.reduce.becomesCredit', { amount: formatMoney(-form.after) })}
        </p>
      ) : null}
      <ReasonField
        label={tm('money.reduce.reason')}
        value={form.reason}
        onChange={form.setReason}
        testId={`${testId}.reason`}
      />
    </MoneyDialog>
  );
}

// ── an owner cancels a payment (the counter asks one to) ───────────────────────────────────────

/** The questions a kind adds under the long list: at 1024 x 520 they would open out of sight. */
const intoView = (node: HTMLElement | null): void => {
  node?.scrollIntoView({ block: 'center' });
};

/**
 * A payment recorded by mistake is cancelled with a reason; the customer's balance goes back up.
 * Someone who may not cancel it (or not this much) asks an owner instead.
 */
export function VoidPaymentDialog({
  entry,
  accounts,
  onDone,
  onAsked,
  onClose,
}: TaskProps & {
  readonly entry: MoneyEntryRow;
  readonly accounts: readonly PaymentAccountRow[];
  readonly onAsked: () => void;
}): React.JSX.Element {
  const { runner, reason, setReason, kind, explain, ask, customer, blocked, submit } =
    useVoidPayment(entry, { onDone, onAsked });
  const drawers = useStoreDrawers();
  const categories = useMoneyCategories();
  const testId = 'money.desk.void';

  return (
    <MoneyDialog
      title={tm(kind.title)}
      runner={runner}
      dirty={reason.trim() !== ''}
      onClose={onClose}
      submitLabel={ask.asking ? ta('approvals.action.ask') : tm(kind.save)}
      onSubmit={submit}
      submitDisabled={reason.trim() === '' || blocked || ask.pending}
      hint={blocked ? tm('money.refusal.overLimit') : null}
      destructive={!ask.asking}
      testId={testId}
    >
      <div className="flex flex-col gap-1 rounded-sm bg-surface-alt p-3">
        <span className="tabular text-title font-bold text-text" data-testid={`${testId}.amount`}>
          {formatMoney(entry.amount)}
        </span>
        <span className="text-body text-text-muted">
          {recordFacts(entry, { accounts, drawers, categories, customer }, kind.title)}
        </span>
      </div>
      {ask.warning === null ? null : (
        <div className="flex gap-2">
          <TriangleAlert size={16} aria-hidden className="mt-1 shrink-0 text-warning" />
          <p
            className="text-body font-semibold text-warning"
            role="alert"
            data-testid={`${testId}.matched`}
          >
            {ask.warning}
          </p>
        </div>
      )}
      <p className="text-body text-text">{explain}</p>
      {ask.limit === null ? null : (
        <p className="text-small text-text-muted" data-testid={`${testId}.limit`}>
          {tm('money.void.limit', { amount: formatMoney(ask.limit) })}
        </p>
      )}
      {ask.withEarlier === null ? null : (
        <p className="text-small text-text-muted" data-testid={`${testId}.withEarlier`}>
          {tm('money.void.withEarlier', { amount: formatMoney(ask.withEarlier) })}
        </p>
      )}
      {ask.asking && ask.mayAsk ? (
        <p className="text-small text-text-muted" data-testid={`${testId}.asks`}>
          {tm(ask.because)}
        </p>
      ) : null}
      <ReasonField
        label={tm('money.void.reason')}
        value={reason}
        onChange={setReason}
        testId={`${testId}.reason`}
      />
    </MoneyDialog>
  );
}
