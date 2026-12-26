/**
 * Card machines on the counter PC: Settlement EDC, where the counter records a machine's slip at
 * closing, and a settlement opened from Cocokkan mutasi to its slip and payments. The rules are the
 * phone's (card-settlement-form.tsx, payment-checks.tsx); only the layout differs.
 */
import { formatDayTimeInText, formatMoney, t } from '@bolusi/i18n';
import { Banner, Button, Chip, Dialog, PhotoTile, Segmented } from '@bolusi/ui-web';
import { CircleAlert, CircleCheck, TriangleAlert } from 'lucide-react';
import type { MediaRef } from '@bolusi/schemas';
import { useState } from 'react';

import { ActionError, QueryPanel } from '../../screen-kit/desktop/index.js';
import { capturedThumbnailRef, useThumbnailState } from '../../screen-kit/index.js';

import { useCardSettlement } from '../card-settlement-form.js';
import { tm } from '../i18n.js';
import {
  CHECK_ANSWER_KEY,
  CHECK_ANSWER_SPOKEN_KEY,
  setLine,
  setMissing,
  setPaymentLine,
  setWords,
  useSetPayments,
  type CheckAnswers,
  type CheckSet,
} from '../payment-checks.js';
import { useMoneyRuntime } from '../runtime.js';

import { ReceiptTile, type TaskProps } from './KasDialogs.js';
import { AmountField, AmountLine, MoneyDialog } from './parts.js';
import { ReceiptViewer } from './ReceiptViewer.js';

/** Settlement EDC: the slip's photo and total; saved, whether Bolusi has the same. */
export function CardSettlementDialog({ onDone, onClose }: TaskProps): React.JSX.Element {
  const form = useCardSettlement(onDone);
  const { runner, last } = form;
  const testId = 'money.desk.card';

  if (form.differs !== null) {
    return (
      <MoneyDialog
        title={tm('money.card.title')}
        runner={runner}
        dirty={false}
        onClose={form.finish}
        submitLabel={tm('money.card.right')}
        onSubmit={form.finish}
        secondary={{
          label: tm('money.card.fix'),
          onClick: form.fix,
          disabled: false,
          testId: `${testId}.fix`,
        }}
        size="md"
        testId={`${testId}.differs`}
      >
        <Banner tone="warning" message={tm('money.card.differs')} />
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-4">
          <div className="flex min-w-0 flex-col gap-2">
            <p className="text-body font-semibold text-text">{tm('money.card.checkSlip')}</p>
            <AmountLine
              label={tm('money.card.total')}
              value={formatMoney(form.differs.amount)}
              testId={`${testId}.saved`}
            />
            <p className="text-small text-text-muted">{tm('money.card.differsHint')}</p>
          </div>
          {form.receipt === null ? null : <SlipPhoto receipt={form.receipt} testId={testId} />}
        </div>
      </MoneyDialog>
    );
  }

  return (
    <MoneyDialog
      title={tm('money.card.title')}
      description={form.receipt === null && !form.settled ? tm('money.card.slipHint') : undefined}
      runner={runner}
      dirty={form.dirty}
      onClose={onClose}
      submitLabel={tm(form.settled ? 'money.card.done' : 'money.card.save')}
      onSubmit={form.settled ? onClose : form.submit}
      nothingToKeep={form.settled}
      submitDisabled={!form.settled && (form.gap !== null || form.machine === null)}
      hint={form.settled ? null : form.gap}
      size="md"
      testId={testId}
    >
      {form.choosesMachine ? (
        <div className="flex flex-col gap-2">
          <span className="text-small font-semibold text-text">{tm('money.card.machine')}</span>
          <Segmented
            label={tm('money.card.machine')}
            options={form.machines.map((row) => ({ value: row.account, label: row.name }))}
            value={form.machine?.account ?? null}
            onChange={form.chooseMachine}
            testId={`${testId}.machine`}
          />
        </div>
      ) : null}
      {form.settled ? (
        <div className="flex items-center justify-between gap-4" data-testid={`${testId}.settled`}>
          <div className="min-w-0">
            {form.choosesMachine ? null : (
              <p className="text-body font-semibold text-text">{form.machine?.name ?? ''}</p>
            )}
            <GapText text={form.waiting ?? ''} tone="success" />
          </div>
          <Button
            label={tm('money.card.another')}
            size="sm"
            onClick={form.startAnyway}
            data-testid={`${testId}.another`}
          />
        </div>
      ) : (
        <div className="grid grid-cols-[1fr_9rem] items-start gap-4">
          <div className="flex min-w-0 flex-col gap-4">
            <div>
              {form.choosesMachine ? null : (
                <p className="text-body font-semibold text-text">{form.machine?.name ?? ''}</p>
              )}
              {form.waiting === null ? null : (
                <p className="text-small text-text-muted" data-testid={`${testId}.waiting`}>
                  {form.waiting}
                </p>
              )}
            </div>
            <AmountField
              label={tm('money.card.total')}
              digits={form.digits}
              onChange={form.setDigits}
              testId={`${testId}.total`}
            />
          </div>
          <ReceiptTile
            label={tm('money.card.slip')}
            take={tm('money.card.slipTake')}
            receipt={form.receipt}
            onCapture={form.takeSlip}
            testId={`${testId}.slip`}
          />
        </div>
      )}
      {last === null ? null : (
        <div
          className="flex items-center justify-between gap-4 border-t border-border pt-3"
          data-testid={`${testId}.last`}
        >
          <div className="min-w-0">
            <p className="text-small text-text-muted">{last.line}</p>
            <GapText
              text={tm(last.agrees ? 'money.card.agrees' : 'money.card.differs')}
              tone={last.agrees ? 'success' : 'danger'}
            />
          </div>
          <Button
            label={tm('money.card.fix')}
            size="sm"
            onClick={form.fixLast}
            data-testid={`${testId}.fixLast`}
          />
        </div>
      )}
    </MoneyDialog>
  );
}

/** A slip beside Bolusi in words, with its mark: the same, or by how much they differ. */
export function GapText({
  text,
  tone,
  testId,
}: {
  readonly text: string;
  readonly tone: 'success' | 'danger';
  readonly testId?: string | undefined;
}): React.JSX.Element {
  const Mark = tone === 'success' ? CircleCheck : TriangleAlert;
  return (
    <span
      className={`text-small font-semibold ${tone === 'success' ? 'text-success' : 'text-danger'}`}
      data-testid={testId}
    >
      <Mark size={14} aria-hidden className="mr-1 inline align-[-2px]" />
      {text}
    </span>
  );
}

/** A settlement's slip, opened large to read its figures. */
function SlipPhoto({
  receipt,
  testId,
}: {
  readonly receipt: MediaRef;
  readonly testId: string;
}): React.JSX.Element {
  const [zoomed, setZoomed] = useState(false);
  const runtime = useMoneyRuntime();
  const slip = useThumbnailState(runtime.loadThumbnail, capturedThumbnailRef(receipt));
  return (
    <>
      <PhotoTile
        caption={tm('money.card.slip')}
        openLabel={tm('money.card.slipOpen')}
        state={slip}
        labels={{
          unavailable: tm('money.move.photoUnavailable'),
          mismatch: tm('money.move.photoMismatch'),
        }}
        onOpen={() => setZoomed(true)}
        testId={`${testId}.slip`}
      />
      <ReceiptViewer
        title={tm('money.card.slip')}
        receipt={zoomed ? receipt : null}
        onClose={() => setZoomed(false)}
      />
    </>
  );
}

/** A settlement's slip beside Bolusi, or a day's own QRIS, and the payments, where one is flagged. */
export function SetPaymentsDialog({
  set,
  today,
  answers,
  onMatched,
  onClose,
}: {
  readonly set: CheckSet;
  /** The day's start. */
  readonly today: number;
  readonly answers: CheckAnswers;
  /** "Cocok" for a day's QRIS, once its payments were looked at. */
  readonly onMatched: (set: CheckSet) => void;
  readonly onClose: () => void;
}): React.JSX.Element {
  const [nonce, setNonce] = useState(0);
  const payments = useSetPayments(set, nonce, today);
  const line = setLine(set);
  const words = setWords(set);
  const { card, day } = set;
  const receipt = set.entry?.receipt ?? null;
  const missing = setMissing(set, payments);
  const { answering, answer } = answers;
  const testId = 'money.desk.checks.card';
  return (
    <>
      <Dialog
        open
        onRequestClose={onClose}
        title={line.title}
        description={line.facts[0]}
        closeLabel={t('core.action.close')}
        size="lg"
        banner={
          answers.errorCode === null ? undefined : (
            <ActionError errorCode={answers.errorCode} onDismiss={answers.clearError} />
          )
        }
        footer={
          <>
            <Button label={t('core.action.close')} onClick={onClose} />
            {day?.outcome === null && day.entryIds.length > 0 ? (
              <Button
                label={tm('money.checks.matched')}
                variant="primary"
                disabled={answering !== null}
                onClick={() => onMatched(set)}
                data-testid={`${testId}.matched`}
              />
            ) : null}
          </>
        }
        testId={testId}
      >
        <div className="flex flex-col gap-4">
          <div className="flex items-start gap-6">
            {receipt === null ? null : <SlipPhoto receipt={receipt} testId={testId} />}
            <div className="flex min-w-0 flex-1 flex-col gap-2">
              {set.entry === null ? null : (
                <AmountLine
                  label={tm('money.card.total')}
                  value={formatMoney(set.entry.amount)}
                  testId={`${testId}.slipTotal`}
                />
              )}
              <AmountLine
                label={tm('money.checks.card.inBolusi')}
                value={formatMoney(day === null ? card.totals.expected : day.total)}
                testId={`${testId}.bookTotal`}
              />
              {day === null || day.arrives === null ? null : (
                <>
                  <AmountLine
                    label={tm('money.checks.qris.fee')}
                    value={formatMoney(day.arrives - day.total)}
                    testId={`${testId}.fee`}
                  />
                  <AmountLine
                    label={tm('money.checks.qris.net')}
                    value={formatMoney(day.arrives)}
                    strong
                    testId={`${testId}.net`}
                  />
                </>
              )}
              {missing === null ? null : (
                <AmountLine
                  label={tm('money.checks.missingTitle')}
                  value={formatMoney(missing)}
                  testId={`${testId}.absent`}
                />
              )}
              {line.gap === null ? null : (
                <AmountLine
                  label={tm('money.count.difference')}
                  value={formatMoney(card?.difference ?? 0)}
                  tone={line.gap.tone}
                  strong
                  testId={`${testId}.gap`}
                />
              )}
              {line.takenBy === null || line.takenBy === '' ? null : (
                <p className="text-small text-text-muted">{line.takenBy}</p>
              )}
            </div>
          </div>
          <QueryPanel query={payments} onRetry={() => setNonce((n) => n + 1)}>
            {(data) =>
              data.rows.length === 0 ? (
                <p className="text-body text-text-muted">{words.none}</p>
              ) : (
                <section>
                  <p className="pb-2 text-small text-text-muted">{words.ask}</p>
                  <ul className="flex flex-col" data-testid={`${testId}.payments`}>
                    {data.rows.map((entry) => {
                      const row = setPaymentLine(entry, data);
                      return (
                        <li
                          key={entry.id}
                          className="grid grid-cols-[minmax(0,1fr)_auto_6.5rem] items-start gap-x-4 border-t border-border py-2"
                          data-testid={`${testId}.entry.${entry.id}`}
                        >
                          <div className="min-w-0">
                            <p className="break-words text-body font-semibold text-text">
                              {row.title}
                            </p>
                            <p className="tabular text-small text-text">{row.facts.join(' · ')}</p>
                            {row.takenBy === null ? null : (
                              <p className="text-small text-text-muted">{row.takenBy}</p>
                            )}
                            {row.state === 'missing' ? (
                              <p
                                className="mt-1 flex flex-wrap items-center gap-2 text-small text-text-muted"
                                data-testid={`${testId}.missing.${entry.id}`}
                              >
                                <Chip label={words.missing} icon={CircleAlert} tone="danger" />
                                {row.checkedBy}
                              </p>
                            ) : null}
                          </div>
                          <span className="tabular whitespace-nowrap text-body font-semibold text-text">
                            {formatMoney(row.amount)}
                          </span>
                          <span>
                            {row.answers.map((outcome) => (
                              <Button
                                key={outcome}
                                label={tm(CHECK_ANSWER_KEY[outcome])}
                                aria-label={tm('money.checks.answerLabel', {
                                  answer: tm(CHECK_ANSWER_SPOKEN_KEY[outcome]),
                                  method: line.method,
                                  amount: formatMoney(entry.amount),
                                  time: formatDayTimeInText(entry.createdAt),
                                })}
                                size="sm"
                                className="w-full"
                                busy={answering === entry.id}
                                disabled={answering !== null && answering !== entry.id}
                                onClick={() => answer(entry, outcome, row.title, words.on)}
                                data-testid={`${testId}.${outcome}.${entry.id}`}
                              />
                            ))}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              )
            }
          </QueryPanel>
        </div>
      </Dialog>
    </>
  );
}
