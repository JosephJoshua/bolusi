// Checking the phones in the store from the counter PC: every phone still here in servisan number
// order, a click (or Space) ticks the one in hand, and typing part of a number narrows the table.
// Saving records the unticked ones as not found, which flags them in Perlu dicek. Leaving with ticks
// asks first; a saved check says what it found.
import { t } from '@bolusi/i18n';
import {
  Button,
  ConfirmDialog,
  PageHeader,
  SearchField,
  StatePanel,
  type ColumnDef,
  RecordNumber,
} from '@bolusi/ui-web';
import { Check, CircleCheck, Smartphone, TriangleAlert } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';

import {
  ActionError,
  QueryPanel,
  overlayOpen,
  typingInField,
} from '../../screen-kit/desktop/index.js';
import { TableFrame } from '../../screen-kit/desktop/table.js';
import { tableView, useTableView } from '../../screen-kit/table-view.js';
import { ticketStatus } from '../flows.js';
import { tn } from '../i18n.js';
import { usePhoneCheck } from '../phone-check-state.js';
import type { TicketSummaryRow } from '../queries.js';
import { StatusChip, TwoLines } from './parts.js';

const NO_FACETS: Readonly<Record<string, never>> = {};

export interface PhoneCheckPageProps {
  readonly onCancel: () => void;
  /** Saved and closed: how many phones were not found. */
  readonly onDone: (missing: number) => void;
  /** Says whether ticks would be lost, so the app asks before another page replaces this one. */
  readonly onRegisterLeaveGuard?:
    ((guard: ((proceed: () => void) => void) | null) => void) | undefined;
}

export function PhoneCheckPage({
  onCancel,
  onDone,
  onRegisterLeaveGuard,
}: PhoneCheckPageProps): React.JSX.Element {
  const [reloadNonce, setReloadNonce] = useState(0);
  const check = usePhoneCheck(reloadNonce);
  const [text, setText] = useState('');
  // Hidden columns; the number box above the table is the search.
  const [view, setView] = useTableView('repair.check', () => tableView(NO_FACETS));
  const [selected, setSelected] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [pendingLeave, setPendingLeave] = useState<(() => void) | null>(null);
  const [saved, setSaved] = useState<number | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const dirty = check.ticked.size > 0 && saved === null;
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  useEffect(() => {
    onRegisterLeaveGuard?.((proceed) => {
      if (!dirtyRef.current) proceed();
      else setPendingLeave(() => proceed);
    });
    return () => onRegisterLeaveGuard?.(null);
  }, [onRegisterLeaveGuard]);
  // "/" goes back to the number box from anywhere on the page, as on the board.
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (overlayOpen() || typingInField(event.target)) return;
      if (event.key === '/' || (event.key === 'k' && event.ctrlKey)) {
        event.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
  const leave = (): void => (dirty ? setPendingLeave(() => onCancel) : onCancel());

  const save = (): void => {
    setAsking(false);
    void check.save().then((done) => {
      if (done !== undefined) setSaved(done.missing);
    });
  };
  const tick = (row: TicketSummaryRow): void => {
    check.toggle(row.id);
    setSelected(row.id);
    // The next phone is typed afresh: the table comes back whole and the box keeps the keyboard.
    if (text !== '') {
      setText('');
      searchRef.current?.focus();
    }
  };

  const rows = check.shown(text);
  const found = check.total - check.missing;
  const columns = useMemo(() => checkColumns(check.ticked), [check.ticked]);
  const trail = [{ key: 'repair', label: tn('repair.board.title'), onSelect: leave }];

  if (saved !== null) {
    return (
      <div className="flex min-h-0 flex-1 flex-col" data-testid="repair.desk.check.done">
        <PageHeader
          title={tn('repair.check.title')}
          trail={trail}
          trailLabel={t('core.nav.trail')}
        />
        <StatePanel
          icon={saved === 0 ? CircleCheck : TriangleAlert}
          title={tn('repair.check.saved')}
          hint={
            saved === 0
              ? tn('repair.check.allFound')
              : tn('repair.check.savedMissing', { count: saved })
          }
          action={
            <Button
              label={tn('repair.check.close')}
              variant="primary"
              onClick={() => onDone(saved)}
              autoFocus
              data-testid="repair.desk.check.close"
            />
          }
        />
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="repair.desk.check">
      <PageHeader
        title={tn('repair.check.title')}
        onBack={leave}
        backLabel={t('core.action.back')}
        trail={trail}
        trailLabel={t('core.nav.trail')}
      >
        <SearchField
          ref={searchRef}
          value={text}
          onChange={setText}
          placeholder={tn('repair.check.searchHint')}
          label={t('core.action.search')}
          clearLabel={tn('repair.board.clearSearch')}
          shortcut="/"
          // Enter ticks the one phone the typed number leaves.
          onPick={() => {
            const only = rows.length === 1 ? rows[0] : undefined;
            if (only !== undefined) tick(only);
          }}
          className="w-full max-w-[520px]"
          testId="repair.desk.check.search"
        />
      </PageHeader>
      <div className="px-6 pb-2">
        <ActionError errorCode={check.runner.errorCode} onDismiss={check.runner.clearError} />
      </div>
      <QueryPanel query={check.phones} onRetry={() => setReloadNonce((n) => n + 1)}>
        {(phones) =>
          phones.length === 0 ? (
            <StatePanel icon={Smartphone} title={tn('repair.board.empty.inStore')} />
          ) : (
            <>
              <TableFrame
                view={{ ...view, text }}
                onViewChange={(next) => {
                  setView({ ...next, text: '' });
                  setText(next.text);
                }}
                // Every phone on one list: a tick left on a later page would be saved as missing.
                // How far the check is, in the row above the table that also holds the columns.
                lead={
                  <span
                    role="status"
                    className="whitespace-nowrap text-body font-semibold text-text"
                    data-testid="repair.desk.check.progress"
                  >
                    {tn('repair.check.progress', { found, total: check.total })}
                  </span>
                }
                rows={rows}
                total={rows.length}
                paged={false}
                loading={false}
                columns={columns}
                lockedColumns={['found', 'number']}
                getRowId={(row) => row.id}
                filtered={false}
                // A worklist being ticked off, not a record to take away.
                download={null}
                onResetFilters={() => setText('')}
                selectedId={selected}
                onSelect={(row) => setSelected(row.id)}
                // A click, Space or Enter ticks the phone in hand, and ticks it off again.
                onActivate={tick}
                activateOnClick
                empty={<StatePanel icon={Smartphone} title={tn('repair.check.noMatches')} />}
                label={tn('repair.check.title')}
                testId="repair.desk.check.table"
              />
              <div
                className="flex flex-wrap items-center justify-end gap-3 border-t border-border bg-surface px-6 py-3"
                data-testid="repair.desk.check.footer"
              >
                <Button
                  label={tn('repair.check.save')}
                  variant="primary"
                  disabled={check.runner.busy}
                  onClick={() => (check.missing === 0 ? save() : setAsking(true))}
                  data-testid="repair.desk.check.save"
                />
              </div>
            </>
          )
        }
      </QueryPanel>
      <ConfirmDialog
        open={asking}
        title={tn('repair.check.confirmTitle', { count: check.missing })}
        message={tn('repair.check.confirmMessage')}
        confirmLabel={tn('repair.check.save')}
        cancelLabel={tn('repair.check.keepChecking')}
        closeLabel={t('core.action.close')}
        onConfirm={save}
        onCancel={() => setAsking(false)}
        testId="repair.desk.check.confirm"
      />
      <ConfirmDialog
        open={pendingLeave !== null}
        title={tn('repair.check.discardTitle')}
        message={tn('repair.check.discardMessage')}
        confirmLabel={tn('repair.check.discard')}
        cancelLabel={tn('repair.check.keepChecking')}
        closeLabel={t('core.action.close')}
        destructive
        onConfirm={() => {
          const proceed = pendingLeave;
          setPendingLeave(null);
          proceed?.();
        }}
        onCancel={() => setPendingLeave(null)}
        testId="repair.desk.check.discard"
      />
    </div>
  );
}

type Column = ColumnDef<TicketSummaryRow, unknown>;

function checkColumns(ticked: ReadonlySet<string>): Column[] {
  return [
    {
      id: 'found',
      header: tn('repair.check.found'),
      meta: { track: '64px' },
      enableSorting: false,
      cell: ({ row: { original: row } }) => {
        const on = ticked.has(row.id);
        // The whole row takes the click; the box only shows the tick, and a reader hears "Ada".
        return (
          <span data-testid={`repair.desk.check.tick.${row.id}`} data-checked={on} data-filled={on}>
            <span
              aria-hidden
              className={
                on
                  ? 'flex size-5 items-center justify-center rounded-[4px] border border-primary bg-primary text-on-primary'
                  : 'flex size-5 items-center justify-center rounded-[4px] border border-text-muted/60'
              }
            >
              {on ? <Check size={14} strokeWidth={3} /> : null}
            </span>
            {on ? <span className="sr-only">{tn('repair.check.found')}</span> : null}
          </span>
        );
      },
    },
    {
      id: 'number',
      accessorFn: (row) => row.ticketNumber,
      header: tn('repair.desk.col.number'),
      meta: { track: '104px' },
      enableSorting: false,
      cell: ({ row: { original: row } }) => <RecordNumber value={row.ticketNumber} />,
    },
    {
      id: 'customer',
      accessorFn: (row) => row.customerName,
      header: tn('repair.desk.col.customer'),
      meta: { track: 'minmax(168px, 2fr)' },
      enableSorting: false,
      cell: ({ row: { original: row } }) => (
        <TwoLines
          first={row.customerName}
          second={[row.deviceBrand, row.deviceModel].filter((s) => s !== '').join(' ')}
          strong
        />
      ),
    },
    {
      id: 'technician',
      accessorFn: (row) => row.technicianName ?? '',
      header: tn('repair.desk.col.technician'),
      meta: { track: 'minmax(132px, 1fr)', fold: 1 },
      enableSorting: false,
      cell: ({ row: { original: row } }) => (
        <span className="text-body text-text">
          {row.technicianName ?? tn('repair.ticket.unassigned')}
        </span>
      ),
    },
    {
      id: 'status',
      accessorFn: (row) => ticketStatus(row),
      header: tn('repair.desk.col.status'),
      meta: { track: 'minmax(160px, 1fr)' },
      enableSorting: false,
      cell: ({ row: { original: row } }) => <StatusChip status={ticketStatus(row)} />,
    },
  ];
}
