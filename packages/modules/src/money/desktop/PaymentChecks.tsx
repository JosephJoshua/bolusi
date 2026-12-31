/**
 * Cek catatan bank on the counter PC: the phone's list (money/screens/PaymentChecks.tsx) as a table
 * an owner works down beside the bank statement, oldest first, answering each payment in its row.
 * Those flagged missing lead; those found today follow the open ones, so a slip can be put right.
 * Card payments are one row a settlement, and the store's own QRIS one row a day; each opens to its
 * payments.
 */
import { formatDayInText, formatDayTimeInText, formatMoney, t } from '@bolusi/i18n';
import {
  Banner,
  Button,
  Chip,
  Segmented,
  ChoiceList,
  ConfirmDialog,
  OverflowText,
  StatePanel,
  TextArea,
  type ColumnDef,
} from '@bolusi/ui-web';
import { BadgeCheck, CircleAlert, CircleCheck, CircleDashed, Clock, FileCheck } from 'lucide-react';
import { useMemo, useState } from 'react';

import { ActionError, QueryPanel } from '../../screen-kit/desktop/index.js';
import { TableFrame } from '../../screen-kit/desktop/table.js';
import { tableView, useTableView } from '../../screen-kit/table-view.js';

import { tm } from '../i18n.js';
import { dayStart, entryLink, type DocumentOpener } from '../kas.js';
import {
  CHECK_ANSWER_KEY,
  CHECK_ANSWER_SPOKEN_KEY,
  CHECK_STATE_KEY,
  checkGroups,
  checkLine,
  itemAmount,
  itemLine,
  liveSet,
  settlesAsDeposit,
  takesFile,
  useBankFilter,
  useCardAnswers,
  useCheckAnswers,
  useMaySettleDeposits,
  usePaymentChecks,
  useSettleDeposit,
  useVoidsMissing,
  type CheckItem,
  type CheckSet,
  type DepositSettlement,
  type PaymentChecks as PaymentChecksData,
} from '../payment-checks.js';
import { MAX_REASON } from '../constants.js';
import type { MoneyEntryRow, PaymentAccountRow } from '../queries.js';
import { useDoneNote } from '../../screen-kit/index.js';
import { GapText, SetPaymentsDialog } from './CardSettlement.js';
import { MoneyDialog } from './parts.js';
import { useMoneyRuntime } from '../runtime.js';
import { matchesByFile } from '../statement-check.js';
import { StatementCheckDialog } from './StatementCheck.js';

export function PaymentChecks({
  now,
  openDocument,
  onVoid,
}: {
  readonly now: () => number;
  /** Opens the servisan or sale a payment was for. */
  readonly openDocument?: DocumentOpener | undefined;
  /** Cancels a payment that never came in. */
  readonly onVoid: (entry: MoneyEntryRow, accounts: readonly PaymentAccountRow[]) => void;
}): React.JSX.Element {
  const answers = useCheckAnswers();
  const { answering, errorCode, clearError, note, clearNote } = answers;
  const { answer, confirm, confirmed, cancel } = useCardAnswers(answers);
  // The settlement or QRIS day opened to its payments.
  const [opened, setOpened] = useState<CheckSet | null>(null);
  const [pages, setPages] = useState(1);
  const [nonce, setNonce] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const checks = usePaymentChecks(pages, nonce, dayStart(now()));
  // A deposit found missing being settled by an owner.
  const [settling, setSettling] = useState<MoneyEntryRow | null>(null);
  // A downloaded statement being matched against the list.
  const [reading, setReading] = useState(false);
  const settled = useDoneNote();
  const byFile = matchesByFile(useMoneyRuntime().hasPermission);
  const maySettle = useMaySettleDeposits();
  const voidsMissing = useVoidsMissing();
  const loaded = checks.status === 'ready' ? checks.data : null;
  const testId = 'money.desk.checks';
  const banks = useBankFilter(loaded);
  // The whole list on one page, as a worklist: the search box only narrows it.
  const [view, setView] = useTableView('money.checks', () => tableView(NO_FACETS));
  const listed = useMemo(() => {
    if (loaded === null) return [];
    const { missing, open, unsettled, matched } = checkGroups(loaded);
    const all = [...missing, ...open, ...unsettled, ...matched];
    const words = view.text.trim().toLowerCase();
    if (words === '') return all;
    return all.filter((item) => {
      const line = itemLine(item, loaded);
      const haystack = [
        line.title,
        ...line.facts,
        line.takenBy ?? '',
        formatMoney(itemAmount(item)),
      ]
        .join(' ')
        .replace(/\u00a0/g, ' ')
        .toLowerCase();
      return words.split(/\s+/).every((word) => haystack.includes(word));
    });
  }, [loaded, view.text]);
  const rows = listed.filter(banks.shows);

  const columns = useMemo((): ColumnDef<CheckItem, unknown>[] => {
    const lineFor = (item: CheckItem) => itemLine(item, loaded ?? NOTHING_LOADED);
    const viewButton = (set: CheckSet) => (
      <Button
        label={tm(set.day === null ? 'money.checks.card.view' : 'money.checks.qris.view')}
        size="sm"
        className="w-full"
        onClick={(event) => {
          event.stopPropagation();
          setOpened(set);
        }}
        data-testid={`${testId}.view.${set.id}`}
      />
    );
    return [
      {
        id: 'payment',
        header: tm('money.checks.col.payment'),
        meta: { track: 'minmax(280px, 1fr)' },
        cell: ({ row: { original: item } }) => {
          const line = lineFor(item);
          // Only where something is wrong: an owner looks at what was sold before cancelling.
          const link =
            line.state === 'missing' && item.entry !== null
              ? entryLink(item.entry, undefined, openDocument)
              : null;
          return (
            <span className="block min-w-0">
              <span className="flex min-w-0 items-center gap-2">
                <OverflowText text={line.title} className="text-body font-semibold text-text" />
                {link === null ? null : (
                  <Button
                    label={tm('money.checks.open')}
                    aria-label={tm('money.history.openDocument', { label: link.label })}
                    variant="text"
                    size="sm"
                    onClick={(event) => {
                      event.stopPropagation();
                      link.open();
                    }}
                    data-testid={`${testId}.document.${item.id}`}
                  />
                )}
              </span>
              {/* What the owner looks for on the statement at full strength; who took it quieter. */}
              <OverflowText
                text={line.facts.join(' \u00b7 ')}
                className="tabular text-small text-text"
              />
              {line.arrives === null ? null : (
                <span className="tabular block text-small font-semibold text-text">
                  {line.arrives}
                </span>
              )}
              {line.takenBy === null ? null : (
                <OverflowText text={line.takenBy} className="text-small text-text-muted" />
              )}
              {line.gap === null ? null : (
                <GapText {...line.gap} testId={`${testId}.gap.${item.id}`} />
              )}
            </span>
          );
        },
      },
      {
        id: 'amount',
        header: tm('money.pay.amount'),
        meta: { track: '136px', align: 'end' },
        cell: ({ row: { original: item } }) => (
          <span className="tabular text-body font-semibold text-text">
            {formatMoney(itemAmount(item))}
          </span>
        ),
      },
      {
        // The phone's groups, as a column: where each payment stands, and who answered it when.
        id: 'status',
        header: tm('money.checks.col.status'),
        meta: { track: 'minmax(208px, 1fr)', afterNumbers: true },
        cell: ({ row: { original: item } }) => {
          const line = lineFor(item);
          return (
            <span className="flex w-full min-w-0 flex-col items-start gap-1">
              <Chip
                label={tm(CHECK_STATE_KEY[line.state])}
                icon={STATE_ICON[line.state]}
                tone={STATE_TONE[line.state]}
              />
              {line.checkedBy === null ? null : (
                // Who answered and when wraps once inside its column; anything longer on hover.
                <OverflowText
                  text={line.checkedBy}
                  lines={2}
                  className="w-full text-small text-text-muted"
                  testId={`${testId}.checked.${item.id}`}
                />
              )}
            </span>
          );
        },
      },
      {
        id: 'answers',
        header: tm('money.checks.col.answer'),
        // Two slots of one width, "Cocok" always in the first, so it sits in one column down the table.
        meta: { track: '216px' },
        cell: ({ row: { original: item } }) => {
          const line = lineFor(item);
          const { entry } = item;
          // Not settled yet: nothing to answer, only its payments to look at.
          if (item.day !== null) {
            return (
              <span className="grid w-full grid-cols-2 gap-2">
                {line.answers.map((outcome) => (
                  <Button
                    key={outcome}
                    label={tm(CHECK_ANSWER_KEY[outcome])}
                    aria-label={tm('money.checks.answerLabel', {
                      answer: tm(CHECK_ANSWER_SPOKEN_KEY[outcome]),
                      method: line.method,
                      amount: formatMoney(item.day.total),
                      time: formatDayInText(item.day.day),
                    })}
                    size="sm"
                    className="w-full"
                    busy={answering === item.id}
                    disabled={answering !== null && answering !== item.id}
                    onClick={(event) => {
                      event.stopPropagation();
                      answer(item, outcome, line.title);
                    }}
                    data-testid={`${testId}.${outcome}.${item.id}`}
                  />
                ))}
                <span className="col-start-2">{viewButton(item)}</span>
              </span>
            );
          }
          if (entry === null) return viewButton(item);
          return (
            <span className="grid w-full grid-cols-2 gap-2">
              {(['matched', 'missing'] as const).map((outcome) =>
                // A deposit flagged missing: its next step in the slot its flag took.
                outcome === 'missing' && maySettle && settlesAsDeposit(entry) ? (
                  <Button
                    key={outcome}
                    label={tm('money.checks.settle.action')}
                    size="sm"
                    className="w-full"
                    disabled={answering !== null}
                    onClick={(event) => {
                      event.stopPropagation();
                      setSettling(entry);
                    }}
                    data-testid={`${testId}.settle.${entry.id}`}
                  />
                ) : line.answers.includes(outcome) ? (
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
                    onClick={(event) => {
                      event.stopPropagation();
                      answer(item, outcome, line.title);
                    }}
                    data-testid={`${testId}.${outcome}.${entry.id}`}
                  />
                ) : (
                  <span key={outcome} />
                ),
              )}
              {item.card === null ? null : <span className="col-span-2">{viewButton(item)}</span>}
              {/* It was never paid: cancelled, the bill is owed again. */}
              {item.card !== null || !voidsMissing(entry) ? null : (
                <span className="col-span-2">
                  <Button
                    label={tm('money.void.save')}
                    aria-label={tm('money.checks.voidLabel', {
                      amount: formatMoney(entry.amount),
                      title: line.title,
                    })}
                    variant="dangerText"
                    size="sm"
                    edge="start"
                    disabled={answering !== null}
                    onClick={(event) => {
                      event.stopPropagation();
                      onVoid(entry, loaded?.accounts ?? []);
                    }}
                    data-testid={`${testId}.void.${entry.id}`}
                  />
                </span>
              )}
            </span>
          );
        },
      },
    ];
  }, [loaded, answering, answer, maySettle, voidsMissing, onVoid, openDocument]);

  return (
    // As wide as the Today tab, so a payment and its amount stay close on a wide screen.
    <div className="flex min-h-0 w-full max-w-6xl flex-1 flex-col" data-testid={testId}>
      {!reading ? null : (
        <StatementCheckDialog
          now={now}
          bankId={banks.bankId}
          onClose={() => setReading(false)}
          onDone={(words) => {
            setReading(false);
            settled.say(words);
            setNonce((n) => n + 1);
          }}
        />
      )}
      {settling === null ? null : (
        <SettleDepositDialog
          entry={settling}
          accounts={loaded?.accounts ?? []}
          onClose={() => setSettling(null)}
          onDone={(words) => {
            setSettling(null);
            settled.say(words);
            setNonce((n) => n + 1);
          }}
        />
      )}
      {opened === null || loaded === null ? null : (
        <SetPaymentsDialog
          set={liveSet(loaded, opened)}
          today={dayStart(now())}
          answers={answers}
          onMatched={(set) => {
            answer(set, 'matched', '');
            setOpened(null);
          }}
          onClose={() => setOpened(null)}
        />
      )}
      <ConfirmDialog
        open={confirm !== null}
        title={confirm?.title ?? ''}
        message={confirm?.message ?? ''}
        confirmLabel={tm('money.checks.card.confirm')}
        cancelLabel={tm('money.checks.card.keep')}
        closeLabel={t('core.action.close')}
        onConfirm={confirmed}
        onCancel={cancel}
        testId={`${testId}.confirmGap`}
      />
      {(settled.note ?? note) === null ? null : (
        <div className="px-6 pb-3">
          <Banner
            tone="success"
            message={settled.note ?? note ?? ''}
            onDismiss={() => {
              settled.say(null);
              clearNote();
            }}
            dismissLabel={t('core.action.close')}
          />
        </div>
      )}
      {errorCode === null ? null : (
        <div className="px-6 pb-3">
          <ActionError errorCode={errorCode} onDismiss={clearError} />
        </div>
      )}
      {checks.status === 'unauthorized' || checks.status === 'error' ? (
        <QueryPanel query={checks} onRetry={() => setNonce((n) => n + 1)}>
          {() => null}
        </QueryPanel>
      ) : (
        <>
          {banks.options === null ? null : (
            <div className="px-6 pt-4">
              <Segmented
                label={tm('money.statement.account')}
                options={banks.options.map(({ value, label, count }) => ({
                  value,
                  label: `${label} (${String(count)})`,
                }))}
                value={banks.value}
                onChange={banks.set}
                crowded="menu"
                testId={`${testId}.bank`}
              />
            </div>
          )}
          <TableFrame
            view={view}
            onViewChange={setView}
            lead={
              // The list by hand is for what the file leaves over; the file also checks the balance.
              !byFile || loaded === null || !takesFile(loaded) ? null : (
                <Button
                  label={tm('money.statement.action')}
                  icon={FileCheck}
                  size="sm"
                  onClick={() => setReading(true)}
                  data-testid={`${testId}.file`}
                />
              )
            }
            rows={rows}
            total={loaded === null ? null : rows.length}
            paged={false}
            loading={checks.status === 'loading'}
            columns={columns}
            lockedColumns={['payment', 'answers']}
            getRowId={(row) => row.id}
            filtered={false}
            // A worklist being checked off; the payments themselves download from Riwayat.
            download={null}
            onResetFilters={() => setView({ ...view, text: '' })}
            selectedId={selected}
            onSelect={(row) => setSelected(row.id)}
            empty={
              <StatePanel
                icon={BadgeCheck}
                title={tm('money.checks.none')}
                testId={`${testId}.empty`}
              />
            }
            // Measured: three lines a payment, a fourth for who answered or a settlement's difference.
            rowHeight={56}
            rowAlign="start"
            label={tm('money.checks.title')}
            testId={`${testId}.table`}
          />
          {loaded?.more === true ? (
            <div className="px-6 py-3">
              <Button
                label={tm('money.history.more')}
                onClick={() => setPages((n) => n + 1)}
                data-testid={`${testId}.more`}
              />
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}

const NOTHING_LOADED: PaymentChecksData = {
  rows: [],
  matched: [],
  cards: [],
  days: [],
  more: false,
  customers: new Map(),
  accounts: [],
};

const NO_FACETS: Readonly<Record<string, never>> = {};

const STATE_ICON = {
  missing: CircleAlert,
  open: CircleDashed,
  matched: CircleCheck,
  unsettled: Clock,
} as const;
const STATE_TONE = {
  missing: 'danger',
  open: 'neutral',
  matched: 'success',
  unsettled: 'neutral',
} as const;

const SETTLE_LABEL = {
  kasbon: 'money.checks.settle.kasbon',
  loss: 'money.checks.settle.loss',
} as const satisfies Record<DepositSettlement, string>;

/**
 * Selesaikan setoran: a deposit the owner found missing becomes a kasbon for whoever deposited it,
 * or the store's loss, with why; asked once more before it is recorded.
 */
/** An owner settles a deposit found missing, or cash that never reached them. */
export function SettleDepositDialog({
  entry,
  accounts,
  onClose,
  onDone,
}: {
  readonly entry: MoneyEntryRow;
  readonly accounts: readonly PaymentAccountRow[];
  readonly onClose: () => void;
  readonly onDone: (note: string) => void;
}): React.JSX.Element {
  const form = useSettleDeposit(entry, accounts, onDone);
  const line = checkLine(entry, accounts, null);
  const testId = 'money.desk.checks.settleDialog';
  return (
    <>
      <MoneyDialog
        title={tm('money.checks.settle.title')}
        description={`${line.title} · ${formatMoney(entry.amount)}`}
        runner={form.runner}
        dirty={form.reason.trim() !== ''}
        onClose={onClose}
        submitLabel={form.confirm.label}
        destructive
        onSubmit={form.ask}
        submitDisabled={form.gap !== null}
        hint={form.gap}
        size="sm"
        testId={testId}
      >
        <p className="text-body text-text-muted">
          {[...line.facts, line.takenBy ?? ''].filter((part) => part !== '').join(' · ')}
        </p>
        {form.choices.length < 2 ? null : (
          <ChoiceList
            label={tm('money.checks.settle.title')}
            options={form.choices.map((value) => ({ value, label: tm(SETTLE_LABEL[value]) }))}
            value={form.choice}
            onChange={form.setChoice}
            testId={`${testId}.choice`}
          />
        )}
        <p className="text-body text-text" data-testid={`${testId}.effect`}>
          {form.hint}
        </p>
        <TextArea
          label={tm('money.checks.settle.reason')}
          value={form.reason}
          onChange={(event) => form.setReason(event.target.value)}
          maxLength={MAX_REASON}
          rows={2}
          data-testid={`${testId}.reason`}
        />
      </MoneyDialog>
      <ConfirmDialog
        open={form.confirming}
        title={form.confirm.title}
        message={form.confirm.message}
        confirmLabel={form.confirm.label}
        cancelLabel={tm('money.checks.settle.keep')}
        closeLabel={t('core.action.close')}
        destructive
        onConfirm={form.save}
        onCancel={form.cancelAsk}
        testId={`${testId}.confirm`}
      />
    </>
  );
}
