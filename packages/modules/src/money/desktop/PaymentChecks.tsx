/**
 * Cocokkan mutasi on the counter PC: the phone's list (money/screens/PaymentChecks.tsx) as a table
 * an owner works down beside the bank statement, oldest first, answering each payment in its row.
 * Those flagged missing lead; those found today follow the open ones, so a slip can be put right.
 */
import { formatDateTime, formatMoney, t } from '@bolusi/i18n';
import { Banner, Button, Chip, OverflowText, StatePanel, type ColumnDef } from '@bolusi/ui-web';
import { BadgeCheck, CircleAlert, CircleCheck, CircleDashed } from 'lucide-react';
import { useMemo, useState } from 'react';

import { ActionError, QueryPanel } from '../../screen-kit/desktop/index.js';
import { TableFrame } from '../../screen-kit/desktop/table.js';
import { tableView, useTableView } from '../../screen-kit/table-view.js';

import { tm } from '../i18n.js';
import { dayStart } from '../kas.js';
import {
  CHECK_ANSWER_KEY,
  CHECK_ANSWER_SPOKEN_KEY,
  CHECK_STATE_KEY,
  checkLine,
  useCheckAnswers,
  usePaymentChecks,
  type PaymentChecks as PaymentChecksData,
} from '../payment-checks.js';
import type { MoneyEntryRow } from '../queries.js';

export function PaymentChecks({ now }: { readonly now: () => number }): React.JSX.Element {
  const { answering, answer, errorCode, clearError, note, clearNote } = useCheckAnswers();
  const [pages, setPages] = useState(1);
  const [nonce, setNonce] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const checks = usePaymentChecks(pages, nonce, dayStart(now()));
  const loaded = checks.status === 'ready' ? checks.data : null;
  const testId = 'money.desk.checks';
  // The whole list on one page, as a worklist: the search box only narrows it.
  const [view, setView] = useTableView('money.checks', () => tableView(NO_FACETS));
  const rows = useMemo(() => {
    const all = [...flaggedFirst(loaded?.rows ?? []), ...(loaded?.matched ?? [])];
    const words = view.text.trim().toLowerCase();
    if (words === '' || loaded === null) return all;
    return all.filter((entry) => {
      const line = lineOf(loaded, entry);
      const haystack = [line.title, ...line.facts, line.takenBy ?? '', formatMoney(entry.amount)]
        .join(' ')
        .replace(/\u00a0/g, ' ')
        .toLowerCase();
      return words.split(/\s+/).every((word) => haystack.includes(word));
    });
  }, [loaded, view.text]);

  const columns = useMemo((): ColumnDef<MoneyEntryRow, unknown>[] => {
    const lineFor = (entry: MoneyEntryRow) =>
      checkLine(
        entry,
        loaded?.accounts ?? [],
        entry.documentId === null ? null : (loaded?.customers.get(entry.documentId) ?? null),
      );
    return [
      {
        id: 'payment',
        header: tm('money.checks.col.payment'),
        meta: { track: 'minmax(280px, 1fr)' },
        cell: ({ row: { original: entry } }) => {
          const line = lineFor(entry);
          return (
            <span className="block min-w-0">
              <OverflowText text={line.title} className="text-body font-semibold text-text" />
              {/* What the owner looks for on the statement at full strength; who took it quieter. */}
              <OverflowText
                text={line.facts.join(' \u00b7 ')}
                className="tabular text-small text-text"
              />
              {line.takenBy === null ? null : (
                <OverflowText text={line.takenBy} className="text-small text-text-muted" />
              )}
            </span>
          );
        },
      },
      {
        id: 'amount',
        header: tm('money.pay.amount'),
        meta: { track: '136px', align: 'end' },
        cell: ({ row: { original: entry } }) => (
          <span className="tabular text-body font-semibold text-text">
            {formatMoney(entry.amount)}
          </span>
        ),
      },
      {
        // The phone's groups, as a column: where each payment stands, and who answered it when.
        id: 'status',
        header: tm('money.checks.col.status'),
        meta: { track: '196px' },
        cell: ({ row: { original: entry } }) => {
          const line = lineFor(entry);
          return (
            <span className="flex w-full min-w-0 flex-col items-start gap-1">
              <Chip
                label={tm(CHECK_STATE_KEY[line.state])}
                icon={STATE_ICON[line.state]}
                tone={STATE_TONE[line.state]}
              />
              {line.checkedBy === null ? null : (
                // One line inside its column, the rest on hover, as the payment's own facts.
                <OverflowText
                  text={line.checkedBy}
                  className="w-full text-small text-text-muted"
                  testId={`${testId}.checked.${entry.id}`}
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
        cell: ({ row: { original: entry } }) => {
          const line = lineFor(entry);
          return (
            <span className="grid w-full grid-cols-2 gap-2">
              {(['matched', 'missing'] as const).map((outcome) =>
                line.answers.includes(outcome) ? (
                  <Button
                    key={outcome}
                    label={tm(CHECK_ANSWER_KEY[outcome])}
                    aria-label={tm('money.checks.answerLabel', {
                      answer: tm(CHECK_ANSWER_SPOKEN_KEY[outcome]),
                      method: line.method,
                      amount: formatMoney(entry.amount),
                      time: formatDateTime(entry.createdAt),
                    })}
                    size="sm"
                    className="w-full"
                    busy={answering === entry.id}
                    disabled={answering !== null && answering !== entry.id}
                    onClick={(event) => {
                      event.stopPropagation();
                      answer(entry, outcome, line.title);
                    }}
                    data-testid={`${testId}.${outcome}.${entry.id}`}
                  />
                ) : (
                  <span key={outcome} />
                ),
              )}
            </span>
          );
        },
      },
    ];
  }, [loaded, answering, answer]);

  return (
    // As wide as the Today tab, so a payment and its amount stay close on a wide screen.
    <div className="flex min-h-0 w-full max-w-6xl flex-1 flex-col" data-testid={testId}>
      {note === null ? null : (
        <div className="px-6 pb-3">
          <Banner
            tone="success"
            message={note}
            onDismiss={clearNote}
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
          <TableFrame
            view={view}
            onViewChange={setView}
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
            // Three lines a payment (for whom, by what and when, who took it), and a fourth for
            // who answered it while any shown payment has an answer.
            rowHeight={rows.some((row) => row.checkedOutcome !== null) ? 96 : 76}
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

const NO_FACETS: Readonly<Record<string, never>> = {};

const STATE_ICON = { missing: CircleAlert, open: CircleDashed, matched: CircleCheck } as const;
const STATE_TONE = { missing: 'danger', open: 'neutral', matched: 'success' } as const;

function lineOf(loaded: PaymentChecksData, entry: MoneyEntryRow) {
  return checkLine(
    entry,
    loaded.accounts,
    entry.documentId === null ? null : (loaded.customers.get(entry.documentId) ?? null),
  );
}

function flaggedFirst(rows: readonly MoneyEntryRow[]): readonly MoneyEntryRow[] {
  return [
    ...rows.filter((row) => row.checkedOutcome === 'missing'),
    ...rows.filter((row) => row.checkedOutcome !== 'missing'),
  ];
}
