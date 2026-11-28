/**
 * Cocokkan mutasi on the counter PC: the phone's list (money/screens/PaymentChecks.tsx) as a table
 * an owner works down beside the bank statement, oldest first, answering each payment in its row.
 */
import { formatDateTime, formatMoney, t } from '@bolusi/i18n';
import {
  Banner,
  Button,
  DataTable,
  OverflowText,
  StatePanel,
  type ColumnDef,
} from '@bolusi/ui-web';
import { BadgeCheck, CircleAlert } from 'lucide-react';
import { useMemo, useState } from 'react';

import { ActionError, QueryPanel } from '../../screen-kit/desktop/index.js';

import { tm } from '../i18n.js';
import {
  CHECK_ANSWER_KEY,
  checkLine,
  useCheckAnswers,
  usePaymentChecks,
} from '../payment-checks.js';
import type { MoneyEntryRow } from '../queries.js';

export function PaymentChecks(): React.JSX.Element {
  const { answering, answer, errorCode, clearError, note, clearNote } = useCheckAnswers();
  const [pages, setPages] = useState(1);
  const [nonce, setNonce] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const checks = usePaymentChecks(pages, nonce);
  const loaded = checks.status === 'ready' ? checks.data : null;
  const testId = 'money.desk.checks';

  const columns = useMemo((): ColumnDef<MoneyEntryRow, unknown>[] => {
    const lineOf = (entry: MoneyEntryRow) =>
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
          const line = lineOf(entry);
          const people = [line.takenBy, line.flaggedBy].filter((part) => part !== null);
          return (
            <span className="block min-w-0">
              <span className="flex min-w-0 items-center gap-3 whitespace-nowrap">
                <span className="text-body font-medium text-text">{line.method}</span>
                {line.missing ? (
                  <span
                    className="inline-flex items-center gap-1 text-small font-semibold text-danger"
                    data-testid={`${testId}.flag.${entry.id}`}
                  >
                    <CircleAlert size={14} aria-hidden />
                    {tm('money.checks.missing')}
                  </span>
                ) : null}
              </span>
              <OverflowText
                text={line.details.join(' · ')}
                className="tabular text-small text-text-muted"
              />
              {people.length === 0 ? null : (
                <OverflowText text={people.join(' · ')} className="text-small text-text-muted" />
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
        id: 'answers',
        header: '',
        // Two slots of one width, "Cocok" always in the first, so it sits in one column down the table.
        meta: { track: '304px' },
        cell: ({ row: { original: entry } }) => {
          const line = lineOf(entry);
          return (
            <span className="grid w-full grid-cols-2 gap-2">
              {line.answers.map((outcome) => (
                <Button
                  key={outcome}
                  label={tm(CHECK_ANSWER_KEY[outcome])}
                  aria-label={tm('money.checks.answerLabel', {
                    answer: tm(CHECK_ANSWER_KEY[outcome]),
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
                    answer(entry, outcome, line.method);
                  }}
                  data-testid={`${testId}.${outcome}.${entry.id}`}
                />
              ))}
            </span>
          );
        },
      },
    ];
  }, [loaded, answering, answer]);

  return (
    // As wide as the Today tab, so a payment and its amount stay close on a wide screen.
    <div className="flex min-h-0 w-full max-w-6xl flex-1 flex-col" data-testid={testId}>
      <div className="flex min-h-14 flex-wrap items-center gap-2 px-6 py-2">
        <p className="text-body text-text-muted">{tm('money.checks.hint')}</p>
      </div>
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
        <DataTable
          rows={loaded?.rows ?? []}
          columns={columns}
          getRowId={(row) => row.id}
          selectedId={selected}
          onSelect={(row) => setSelected(row.id)}
          // Oldest first, as a statement reads.
          sortable={false}
          scrollKey="checks"
          // Three lines a payment: method, when and what for, and who took and flagged it.
          rowHeight={76}
          onEndReached={loaded?.more === true ? () => setPages((n) => n + 1) : undefined}
          loading={checks.status === 'loading'}
          empty={
            <StatePanel
              icon={BadgeCheck}
              title={tm('money.checks.none')}
              testId={`${testId}.empty`}
            />
          }
          label={tm('money.checks.title')}
          testId={`${testId}.table`}
        />
      )}
    </div>
  );
}
