/**
 * Card machines on the counter PC: Settlement EDC, where the counter records a machine's slip at
 * closing, and a settlement opened from Cocokkan mutasi to its slip and payments. The rules are the
 * phone's (card-settlement-form.tsx, payment-checks.tsx); only the layout differs.
 */
import { formatDayTimeInText, formatMoney, t } from '@bolusi/i18n';
import { Banner, Button, Dialog, PhotoTile, Segmented } from '@bolusi/ui-web';
import { CircleCheck, TriangleAlert } from 'lucide-react';
import { useState } from 'react';

import { ActionError, QueryPanel } from '../../screen-kit/desktop/index.js';
import { capturedThumbnailRef, useThumbnailState } from '../../screen-kit/index.js';

import { useCardSettlement } from '../card-settlement-form.js';
import type { CardSettlementRow } from '../card-settlements.js';
import { tm } from '../i18n.js';
import {
  CHECK_ANSWER_KEY,
  CHECK_ANSWER_SPOKEN_KEY,
  cardLine,
  cardPaymentLine,
  useCardPayments,
  type CheckAnswers,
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
        testId={`${testId}.differs`}
      >
        <Banner tone="warning" message={tm('money.card.differs')} />
        <AmountLine
          label={tm('money.card.total')}
          value={formatMoney(form.differs.amount)}
          strong
          testId={`${testId}.saved`}
        />
        <p className="text-body text-text">{tm('money.card.checkSlip')}</p>
        <p className="text-small text-text-muted">{tm('money.card.differsHint')}</p>
      </MoneyDialog>
    );
  }

  return (
    <MoneyDialog
      title={tm('money.card.title')}
      description={tm('money.card.slipHint')}
      runner={runner}
      dirty={form.dirty}
      onClose={onClose}
      submitLabel={tm('money.card.save')}
      onSubmit={form.submit}
      submitDisabled={form.gap !== null || form.machine === null}
      hint={form.gap}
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

/** One settlement's slip beside Bolusi, and its payments, where one is flagged missing. */
export function CardPaymentsDialog({
  card,
  answers,
  onClose,
}: {
  readonly card: CardSettlementRow;
  readonly answers: CheckAnswers;
  readonly onClose: () => void;
}): React.JSX.Element {
  const [nonce, setNonce] = useState(0);
  const [zoomed, setZoomed] = useState(false);
  const runtime = useMoneyRuntime();
  const payments = useCardPayments(card, nonce);
  const line = cardLine(card);
  const receipt = card.entry?.receipt ?? null;
  const slip = useThumbnailState(
    runtime.loadThumbnail,
    receipt === null ? null : capturedThumbnailRef(receipt),
  );
  const { answering, answer } = answers;
  const testId = 'money.desk.checks.card';
  return (
    <>
      <Dialog
        open
        onRequestClose={onClose}
        title={card.name}
        description={line.facts.join(' · ')}
        closeLabel={t('core.action.close')}
        size="lg"
        banner={
          answers.errorCode === null ? undefined : (
            <ActionError errorCode={answers.errorCode} onDismiss={answers.clearError} />
          )
        }
        footer={<Button label={t('core.action.close')} onClick={onClose} />}
        testId={testId}
      >
        <div className="flex flex-col gap-4">
          <div className="flex items-start gap-6">
            {receipt === null ? null : (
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
            )}
            <div className="flex min-w-0 flex-1 flex-col gap-2">
              {card.entry === null ? null : (
                <AmountLine
                  label={tm('money.card.total')}
                  value={formatMoney(card.entry.amount)}
                  testId={`${testId}.slipTotal`}
                />
              )}
              <AmountLine
                label={tm('money.checks.card.inBolusi')}
                value={formatMoney(card.totals.expected)}
                testId={`${testId}.bookTotal`}
              />
              {line.gap === null ? null : (
                <AmountLine
                  label={tm('money.count.difference')}
                  value={
                    card.difference === 0 || card.difference === null
                      ? line.gap.text
                      : formatMoney(card.difference)
                  }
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
                <p className="text-body text-text-muted">{tm('money.checks.card.none')}</p>
              ) : (
                <ul className="flex flex-col" data-testid={`${testId}.payments`}>
                  {data.rows.map((entry) => {
                    const row = cardPaymentLine(entry, data);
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
                              className="text-small font-semibold text-danger"
                              data-testid={`${testId}.missing.${entry.id}`}
                            >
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
                                method: card.name,
                                amount: formatMoney(entry.amount),
                                time: formatDayTimeInText(entry.createdAt),
                              })}
                              size="sm"
                              className="w-full"
                              busy={answering === entry.id}
                              disabled={answering !== null && answering !== entry.id}
                              onClick={() => answer(entry, outcome, row.title)}
                              data-testid={`${testId}.${outcome}.${entry.id}`}
                            />
                          ))}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )
            }
          </QueryPanel>
        </div>
      </Dialog>
      <ReceiptViewer
        title={tm('money.card.slip')}
        receipt={zoomed ? receipt : null}
        onClose={() => setZoomed(false)}
      />
    </>
  );
}
