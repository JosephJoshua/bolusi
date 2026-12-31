// Checking the phones in the store from the counter PC: every phone still here in servisan number
// order, a click (or Space) ticks the one in hand, and typing part of a number narrows the table.
// Saving records the unticked ones as not found, which flags them in Perlu dicek. Leaving with ticks
// asks first; a saved check says what it found. "HP tanpa nota" notes a phone that has no servisan,
// for the main owner to look into.
import { t } from '@bolusi/i18n';
import {
  Button,
  CaptureTile,
  ConfirmDialog,
  PageHeader,
  SearchField,
  StatePanel,
  TextField,
  type ColumnDef,
  RecordNumber,
} from '@bolusi/ui-web';
import { Check, CircleCheck, Plus, Smartphone, TriangleAlert, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';

import { MAX_UNLISTED_WHAT } from '../constants.js';
import { technicianLabel } from '../labels.js';
import { ActionError, QueryPanel } from '../../screen-kit/desktop/index.js';
import { TableFrame } from '../../screen-kit/desktop/table.js';
import { tableView, useTableView } from '../../screen-kit/table-view.js';
import { ticketStatus } from '../flows.js';
import { tn } from '../i18n.js';
import {
  checkDoneText,
  unlistedName,
  usePhoneCheck,
  useUnlistedForm,
  type PhoneCheckDone,
  type UnlistedPhone,
} from '../phone-check-state.js';
import type { TicketSummaryRow } from '../queries.js';
import { StatusChip, TwoLines, photoLabels } from './parts.js';
import { CapturedTile, StepDialog, useLeaveGuard } from './steps.js';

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
  const [saved, setSaved] = useState<PhoneCheckDone | null>(null);
  const [adding, setAdding] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);

  const dirty = check.dirty && saved === null;
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  useEffect(() => {
    onRegisterLeaveGuard?.((proceed) => {
      if (!dirtyRef.current) proceed();
      else setPendingLeave(() => proceed);
    });
    return () => onRegisterLeaveGuard?.(null);
  }, [onRegisterLeaveGuard]);
  const leave = (): void => (dirty ? setPendingLeave(() => onCancel) : onCancel());

  const save = (): void => {
    setAsking(false);
    void check.save().then((done) => {
      if (done !== undefined) setSaved(done);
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
          icon={saved.missing === 0 ? CircleCheck : TriangleAlert}
          title={tn('repair.check.saved')}
          hint={checkDoneText(saved, check.total)}
          action={
            <Button
              label={tn('repair.check.close')}
              variant="primary"
              onClick={() => onDone(saved.missing)}
              autoFocus
              data-testid="repair.desk.check.close"
            />
          }
        />
      </div>
    );
  }

  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      data-testid="repair.desk.check"
      // The window's close guard asks before the ticks are lost.
      data-unsaved={dirty || undefined}
    >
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
        {(phones) => (
          <>
            {phones.length === 0 ? (
              <StatePanel icon={Smartphone} title={tn('repair.board.empty.inStore')} />
            ) : (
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
            )}
            <div
              className="flex flex-wrap items-center justify-end gap-3 border-t border-border bg-surface px-6 py-3"
              data-testid="repair.desk.check.footer"
            >
              <ul
                className="mr-auto flex min-w-0 flex-wrap items-center gap-2"
                aria-label={tn('repair.check.unlisted')}
              >
                {check.unlisted.length === 0 ? null : (
                  <li className="text-body text-text" aria-hidden>
                    {tn('repair.check.unlisted')}
                  </li>
                )}
                {check.unlisted.map((phone, index) => (
                  <li key={phone.photo?.mediaId ?? `${String(index)}:${String(phone.what)}`}>
                    <Button
                      label={unlistedName(phone, index)}
                      aria-label={tn('repair.check.unlistedRemoveNamed', {
                        name: unlistedName(phone, index),
                      })}
                      icon={X}
                      size="sm"
                      onClick={() => check.removeUnlisted(phone)}
                      data-testid={`repair.desk.check.unlistedRow.${String(index)}`}
                    />
                  </li>
                ))}
              </ul>
              {check.mayAddUnlisted ? (
                <Button
                  label={tn('repair.check.unlistedOpen')}
                  icon={Plus}
                  onClick={() => setAdding(true)}
                  data-testid="repair.desk.check.unlisted"
                />
              ) : null}
              <Button
                label={tn('repair.check.save')}
                variant="primary"
                disabled={check.runner.busy || (check.total === 0 && check.unlisted.length === 0)}
                onClick={() => (check.missing === 0 ? save() : setAsking(true))}
                data-testid="repair.desk.check.save"
              />
            </div>
          </>
        )}
      </QueryPanel>
      {adding ? (
        <UnlistedDialog
          onAdd={(phone) => {
            check.addUnlisted(phone);
            setAdding(false);
          }}
          onClose={() => setAdding(false)}
        />
      ) : null}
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

/** A phone on the shelf without a slip: a photo of it, or what it is. */
function UnlistedDialog({
  onAdd,
  onClose,
}: {
  readonly onAdd: (phone: UnlistedPhone) => void;
  readonly onClose: () => void;
}): React.JSX.Element {
  const form = useUnlistedForm(onAdd);
  const leave = useLeaveGuard(form.dirty, onClose);
  const testId = 'repair.desk.unlisted';
  return (
    <>
      <StepDialog
        title={tn('repair.check.unlisted')}
        runner={form.runner}
        stale={null}
        onRequestClose={leave.requestClose}
        testId={testId}
        note={form.missing}
        footer={
          <Button
            label={tn('repair.check.unlistedAdd')}
            variant="primary"
            disabled={form.missing !== null}
            onClick={form.add}
            data-testid={`${testId}.add`}
          />
        }
      >
        <div className="flex flex-col gap-6">
          <div className="grid grid-cols-3 gap-3">
            {form.photo === null ? (
              <CaptureTile
                label={tn('repair.check.unlistedPhoto')}
                actionLabel={tn('repair.photo.take')}
                state={null}
                labels={photoLabels()}
                onCapture={form.take}
                testId={`${testId}.photo`}
              />
            ) : (
              <CapturedTile
                label={tn('repair.check.unlistedPhoto')}
                photo={form.photo}
                onRetake={form.take}
                testId={`${testId}.photo`}
              />
            )}
          </div>
          <TextField
            label={tn('repair.check.unlistedWhat')}
            placeholder={tn('repair.check.unlistedExample')}
            value={form.what}
            onChange={(event) => form.setWhat(event.target.value)}
            maxLength={MAX_UNLISTED_WHAT}
            data-testid={`${testId}.what`}
          />
        </div>
      </StepDialog>
      {leave.confirm}
    </>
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
                  ? 'flex size-5 items-center justify-center rounded-xs border border-primary bg-primary text-on-primary'
                  : 'flex size-5 items-center justify-center rounded-xs border border-text-muted/60'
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
        <span className="text-body text-text">{technicianLabel(row)}</span>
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
