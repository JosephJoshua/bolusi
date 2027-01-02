// Whether this PC's work has reached the server: a quiet line in the title bar, and a panel with the detail and "Sinkronkan sekarang". The phone's sync status rules decide every word
// (shared model); only the layout is the PC's.
import {
  formatRelative,
  t,
  translateErrorCode,
  translateOpType,
  translateRejection,
  keepNumbersWhole,
} from '@bolusi/i18n';
import {
  colleagueRefusalLine,
  firstSyncLines,
  firstSyncPercent,
  heldForOwner,
  lastContactLine,
  manualSync,
  manualSyncErrorShown,
  photosFailed,
  photosFailedLead,
  photosFailedWords,
  photosWaiting,
  problemWords,
  reassuranceMessage,
  refusedOpIds,
  refusedOps,
  soleProblem,
  syncTitle,
  syncLead,
  syncProblems,
  syncTitleState,
  type ColleagueRefusals,
  type RefillOf,
  type RejectedOpRow,
  type SyncStatusInput,
  type SyncTitleState,
} from '@bolusi/device/models/sync-status/model';
import { useRefill } from '@bolusi/modules/screen-kit';
import { Banner, Button, Dialog, Fact, FactGrid, Tooltip } from '@bolusi/ui-web';
import { clsx } from 'clsx';
import {
  CircleAlert,
  CircleCheck,
  Clock,
  CloudOff,
  CloudUpload,
  RefreshCw,
  type LucideIcon,
} from 'lucide-react';
import { useTick } from '@bolusi/modules/screen-kit';
import { useMemo, useState } from 'react';

import { BAR_CONTROL } from './TitleBar.js';
import { useUpdateStep, useUpdateWhenNeeded } from './updates.js';

// Keyed by what the line says, so photos still waiting never show the all-sent tick.
const ICON: Readonly<Record<SyncTitleState, LucideIcon>> = {
  synced: CircleCheck,
  pending: CloudUpload,
  photosPending: CloudUpload,
  heldForOwner: Clock,
  syncing: RefreshCw,
  offline: CloudOff,
  unreached: CloudOff,
  attention: CircleAlert,
};

// On the dark title bar: only "all sent" and "check this" take a colour; the rest stay quiet.
const TONE: Readonly<Record<SyncTitleState, string | undefined>> = {
  synced: 'text-chrome-success',
  pending: undefined,
  photosPending: undefined,
  heldForOwner: undefined,
  syncing: undefined,
  offline: undefined,
  unreached: undefined,
  attention: 'text-chrome-warning',
};

/** How many refused changes the panel lists; the rest wait behind "Tampilkan lainnya". */
const REJECTED_SHOWN = 20;

/** How often "Terakhir terhubung …" and the staleness are read again without a new snapshot. */
export const SYNC_AGE_REFRESH_MS = 30_000;

/**
 * The snapshot with its `now` moved on by the time since it arrived. A server that hangs sends no
 * new snapshot, and "baru saja" must still turn into "5 menit lalu". The core's clock stays the
 * reference; only the time passed is read here.
 */
function useAgedInput(input: SyncStatusInput): SyncStatusInput {
  useTick(SYNC_AGE_REFRESH_MS);
  const arrivedAt = useMemo(() => ({ input, at: Date.now() }), [input]);
  return { ...input, now: input.now + Math.max(0, Date.now() - arrivedAt.at) };
}

export function SyncStatusButton({
  input: snapshot,
  open,
  onOpenChange: setOpen,
  onSyncNow,
  onReenrol,
  onMarkRejectedHandled,
  refillOf,
  onOpenTicket,
}: {
  readonly input: SyncStatusInput;
  /** The panel; the app holds it, since a refused change on a servisan opens it too. */
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onSyncNow: () => void;
  /** Opens registration again, for when the server no longer knows this PC. */
  readonly onReenrol: () => void;
  /** The person has dealt with the refused changes listed; they stop asking for attention. */
  readonly onMarkRejectedHandled: (opIds: readonly string[]) => void;
  /** "Isi lagi" on a refused intake or sale this person may still record, else null. */
  readonly refillOf?: RefillOf | undefined;
  /** Opens the servisan a refused change was about; absent for someone without that place. */
  readonly onOpenTicket?: ((ticketId: string) => void) | undefined;
}): React.JSX.Element {
  const input = useAgedInput(snapshot);
  useUpdateWhenNeeded(syncProblems(input).some((problem) => problem.kind === 'appUpdateNeeded'));
  const state = syncTitleState(input);
  const Icon = ICON[state];
  const title = syncTitle(input, 'computer');
  return (
    <>
      {/* A narrow window keeps the icon, named by its tooltip; a wide one says it in words too. */}
      <Tooltip label={title} side="bottom">
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label={title}
          data-testid="desktop.sync"
          data-state={state}
          className={BAR_CONTROL}
        >
          <Icon
            size={16}
            aria-hidden
            className={clsx('shrink-0', TONE[state], state === 'syncing' && 'animate-spin')}
          />
          <span className="hidden whitespace-nowrap @min-[56rem]:inline">{title}</span>
        </button>
      </Tooltip>
      <SyncStatusDialog
        open={open}
        input={input}
        onClose={() => setOpen(false)}
        onSyncNow={onSyncNow}
        onMarkRejectedHandled={onMarkRejectedHandled}
        refillOf={closing(refillOf, () => setOpen(false))}
        onOpenTicket={
          onOpenTicket === undefined
            ? undefined
            : (ticketId) => {
                setOpen(false);
                onOpenTicket(ticketId);
              }
        }
        onReenrol={() => {
          setOpen(false);
          onReenrol();
        }}
      />
    </>
  );
}

/** The panel closes over the form it opened. */
const closing =
  (refillOf: RefillOf | undefined, close: () => void): RefillOf =>
  (row) => {
    const refill = refillOf?.(row) ?? null;
    return refill === null
      ? null
      : async () => {
          const opened = await refill();
          if (opened) close();
          return opened;
        };
  };

function SyncStatusDialog({
  open,
  input,
  onClose,
  onSyncNow,
  onReenrol,
  onMarkRejectedHandled,
  refillOf,
  onOpenTicket,
}: {
  readonly open: boolean;
  readonly input: SyncStatusInput;
  readonly onClose: () => void;
  readonly onSyncNow: () => void;
  readonly onReenrol: () => void;
  readonly onMarkRejectedHandled: (opIds: readonly string[]) => void;
  /** "Isi lagi" on a refused intake or sale this person may still record, else null. */
  readonly refillOf?: RefillOf | undefined;
  /** Opens the servisan a refused change was about; absent for someone without that place. */
  readonly onOpenTicket?: ((ticketId: string) => void) | undefined;
}): React.JSX.Element {
  const [rejectedShown, setRejectedShown] = useState(REJECTED_SHOWN);
  const [checkingFor, setCheckingFor] = useState<string | null>(null);
  const checking = input.colleagueRefusals.find(({ userId }) => userId === checkingFor);
  const refused = refusedOps(input);
  const shownRefused = refused.slice(0, rejectedShown);
  const refillable = shownRefused.find((row) => (refillOf?.(row) ?? null) !== null);
  const canRefill = refillable !== undefined;
  const held = heldForOwner(input);
  const manual = manualSync(input);
  const manualError = manualSyncErrorShown(input);
  const waitingPhotos = photosWaiting(input);
  const failedPhotos = photosFailed(input);
  const failedLead = photosFailedLead(input);
  const update = useUpdateStep();
  // One filled action (design guide §2): checking refused changes, else sending when work waits.
  // With nothing waiting, "Sinkronkan sekarang" is a quiet link: still how someone checks the line.
  const lead = syncLead(input, true);
  const sending =
    manual.kind === 'busy' || input.loopState === 'pushing' || input.loopState === 'pulling';
  // Only refusals are checked off here: held work leaves the list by itself once the owner decides,
  // synced if taken in, refused if turned down.
  const lastContact = lastContactLine(input);
  const firstSync =
    input.firstSync === null
      ? null
      : {
          ...firstSyncLines(input.firstSync, 'computer'),
          percent: firstSyncPercent(input.firstSync),
        };
  // The notice to update carries its own button: sending again cannot bring the data in.
  const problems = syncProblems(input);
  const updateNeeded = problems.some((problem) => problem.kind === 'appUpdateNeeded');
  // The one problem there is stands in the title; several are each a part of the panel.
  const sole = soleProblem(input);
  const listed = problems.filter(
    ({ kind }) => kind !== sole && kind !== 'rejected' && kind !== 'appUpdateNeeded',
  );
  // All synced, or only waiting to connect: the title and its line say everything.
  const hasParts =
    firstSync !== null ||
    input.pendingOperationCount > 0 ||
    waitingPhotos > 0 ||
    manualError !== null ||
    listed.length > 0 ||
    (failedPhotos > 0 && !failedLead) ||
    (updateNeeded && (lead !== 'update' || sole === null || update.status !== null)) ||
    refused.length > 0 ||
    held.length > 0 ||
    input.colleagueRefusals.length > 0;
  const markHandled = (): void => onMarkRejectedHandled(refusedOpIds(shownRefused));
  return (
    <Dialog
      open={open}
      onRequestClose={onClose}
      title={syncTitle(input, 'computer')}
      description={
        <>
          <span className="block">
            {sole === 'appUpdateNeeded' ? update.message : reassuranceMessage(input, 'computer')}
          </span>
          {lastContact === null ? null : (
            <span className="block" data-testid="desktop.sync.lastContact">
              {lastContact}
            </span>
          )}
        </>
      }
      closeLabel={t('core.action.close')}
      size="md"
      testId="desktop.sync.dialog"
      footer={
        // Sending cannot help a PC the server forgot: registering it again is the one way on.
        lead === 'reenroll' ? (
          <Button
            label={t('auth.pc.unrecognised.action')}
            variant="primary"
            onClick={onReenrol}
            data-testid="desktop.sync.reenrol"
          />
        ) : lead === 'markHandled' ? (
          <>
            <Button
              label={t('sync.action.syncNow')}
              variant="text"
              icon={RefreshCw}
              busy={sending}
              disabled={manual.kind === 'disabled'}
              onClick={onSyncNow}
              data-testid="desktop.sync.now"
            />
            <Button
              label={t('sync.rejected.handled')}
              // What can still be filled in again comes before saying it was checked.
              variant={canRefill ? 'secondary' : 'primary'}
              onClick={markHandled}
              data-testid="desktop.sync.rejected.handled"
            />
          </>
        ) : lead === 'update' ? (
          update.button?.(true)
        ) : (
          <Button
            label={t(failedLead ? 'sync.media.retry' : 'sync.action.syncNow')}
            variant={lead === 'syncNow' ? 'primary' : 'secondary'}
            icon={RefreshCw}
            busy={sending}
            disabled={manual.kind === 'disabled'}
            onClick={onSyncNow}
            data-testid="desktop.sync.now"
          />
        )
      }
    >
      {hasParts ? (
        <>
          <div className="flex flex-col gap-6">
            {/* Only what is waiting is counted: a zero says nothing the title has not. */}
            {firstSync === null ? null : (
              // A new PC's first sync, as a fact like the counts below: calm, since work can go on.
              <div className="flex flex-col gap-2" data-testid="desktop.sync.firstSync">
                <Fact
                  label={firstSync.progress}
                  value={`${String(firstSync.percent)}%`}
                  wide
                  testId="desktop.sync.firstSync.percent"
                />
                <div
                  role="progressbar"
                  aria-label={t('sync.firstSync.title')}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={firstSync.percent}
                  className="h-1.5 overflow-hidden rounded-full bg-border"
                >
                  <div
                    className="h-full bg-primary"
                    style={{ width: `${String(firstSync.percent)}%` }}
                  />
                </div>
                <p className="text-small text-text-muted">{firstSync.explain}</p>
              </div>
            )}
            {input.pendingOperationCount === 0 && waitingPhotos === 0 ? null : (
              <FactGrid>
                {input.pendingOperationCount === 0 ? null : (
                  <Fact
                    label={t('sync.status.changesLabel')}
                    value={t('sync.status.waitingCount', { count: input.pendingOperationCount })}
                    testId="desktop.sync.waiting.changes"
                  />
                )}
                {waitingPhotos === 0 ? null : (
                  <Fact
                    label={t('sync.status.photosLabel')}
                    value={t('sync.status.waitingCount', { count: waitingPhotos })}
                    testId="desktop.sync.waiting.photos"
                  />
                )}
              </FactGrid>
            )}
            {/* The answer to "Sinkronkan sekarang" when it did not get through; the loop keeps retrying. */}
            {manualError === null ? null : (
              <div data-testid="desktop.sync.manualError">
                <Banner tone="warning" message={translateErrorCode(manualError)} />
              </div>
            )}
            {listed.map(({ kind }) => {
              const { title, body } = problemWords(input, kind, 'computer');
              return <Banner key={kind} tone="warning" message={`${title}. ${body}`} />;
            })}
            {failedPhotos === 0 || failedLead ? null : (
              <Banner
                tone="warning"
                message={`${photosFailedWords(input, 'computer').title}. ${photosFailedWords(input, 'computer').body}`}
              />
            )}
            {updateNeeded ? (
              <div className="flex flex-col gap-2 empty:hidden">
                {sole === 'appUpdateNeeded' ? null : (
                  <Banner
                    tone="warning"
                    message={update.message}
                    action={lead === 'update' ? undefined : update.button?.(false)}
                  />
                )}
                <p className="text-small text-text-muted empty:hidden" role="status">
                  {update.status}
                </p>
              </div>
            ) : null}
            {refused.length === 0 ? null : (
              <section className="flex flex-col gap-2" data-testid="desktop.sync.rejected">
                <h3 className="text-heading font-semibold text-text">
                  {t('sync.rejected.title', { count: refused.length })}
                </h3>
                <OpList
                  rows={shownRefused}
                  now={input.now}
                  held={false}
                  refillOf={refillOf}
                  leads={refillable?.opId}
                  onOpenTicket={onOpenTicket}
                />
                {refused.length > rejectedShown ? (
                  <Button
                    label={t('sync.rejected.more', {
                      count: Math.min(refused.length - rejectedShown, REJECTED_SHOWN),
                    })}
                    variant="text"
                    className="self-start"
                    onClick={() => setRejectedShown((shown) => shown + REJECTED_SHOWN)}
                  />
                ) : null}
              </section>
            )}
            {held.length === 0 ? null : (
              // Held for the owner, not refused: the owner may still take it in from Perlu dicek.
              <section className="flex flex-col gap-2" data-testid="desktop.sync.held">
                <h3 className="text-heading font-semibold text-text">
                  {t('sync.held.title', { count: held.length })}
                </h3>
                <p className="text-small text-text-muted">{t('sync.held.explain')}</p>
                <OpList rows={held} now={input.now} held />
              </section>
            )}
            {input.colleagueRefusals.length === 0 ? null : (
              // Who and how much. What it was only its maker reads, or an owner once that person has left.
              <section className="flex flex-col gap-2" data-testid="desktop.sync.colleagueRefusals">
                <h3 className="text-heading font-semibold text-text">
                  {t('sync.colleague.title')}
                </h3>
                {input.colleagueRefusals.map((refusals) => (
                  <Banner
                    key={refusals.userId}
                    tone="warning"
                    // Why one opens and the next does not.
                    message={`${colleagueRefusalLine(refusals)}. ${t(
                      refusals.toCheck === null ? 'sync.colleague.tell' : 'sync.colleague.left',
                    )}`}
                    action={
                      refusals.toCheck === null ? undefined : (
                        <Button
                          label={t('core.action.view')}
                          aria-label={`${t('core.action.view')}, ${colleagueRefusalLine(refusals)}`}
                          size="sm"
                          onClick={() => setCheckingFor(refusals.userId)}
                          data-testid="desktop.sync.colleague.open"
                        />
                      )
                    }
                  />
                ))}
              </section>
            )}
          </div>
          {checking?.toCheck == null ? null : (
            <LeaverRefusalsDialog
              refusals={checking}
              rows={checking.toCheck}
              now={input.now}
              onClose={() => setCheckingFor(null)}
              onMarkHandled={(opIds) => {
                // Closed first, so a second click cannot clear the next ones unseen.
                setCheckingFor(null);
                onMarkRejectedHandled(opIds);
              }}
            />
          )}
        </>
      ) : null}
    </Dialog>
  );
}

/** What was refused of someone who left, for the owner to read and mark checked in their place. */
function LeaverRefusalsDialog({
  refusals,
  rows,
  now,
  onClose,
  onMarkHandled,
}: {
  readonly refusals: ColleagueRefusals;
  readonly rows: readonly RejectedOpRow[];
  readonly now: number;
  readonly onClose: () => void;
  readonly onMarkHandled: (opIds: readonly string[]) => void;
}): React.JSX.Element {
  const [limit, setLimit] = useState(REJECTED_SHOWN);
  const shown = rows.slice(0, limit);
  return (
    <Dialog
      open
      onRequestClose={onClose}
      title={colleagueRefusalLine(refusals)}
      closeLabel={t('core.action.close')}
      size="md"
      testId="desktop.sync.colleague.dialog"
      footer={
        <Button
          label={t('sync.rejected.handled')}
          variant="primary"
          onClick={() => onMarkHandled(refusedOpIds(shown))}
          data-testid="desktop.sync.colleague.handled"
        />
      }
    >
      <div className="flex flex-col gap-2">
        <OpList rows={shown} now={now} held={false} />
        {rows.length > limit ? (
          <Button
            label={t('sync.rejected.more', {
              count: Math.min(rows.length - limit, REJECTED_SHOWN),
            })}
            variant="text"
            className="self-start"
            onClick={() => setLimit((before) => before + REJECTED_SHOWN)}
          />
        ) : null}
      </div>
    </Dialog>
  );
}

/**
 * The person's changes the server turned back, or holds for the owner. A refusal leads with why and
 * what to do; held work shares one reason, said once above the list, so each row leads with which
 * change it was instead.
 */
function OpList({
  rows,
  now,
  held,
  refillOf,
  leads,
  onOpenTicket,
}: {
  readonly rows: readonly RejectedOpRow[];
  readonly now: number;
  readonly held: boolean;
  readonly refillOf?: RefillOf | undefined;
  /** The row whose "Isi lagi" is the panel's next step. */
  readonly leads?: string | undefined;
  readonly onOpenTicket?: ((ticketId: string) => void) | undefined;
}): React.JSX.Element {
  return (
    <ul className="flex flex-col divide-y divide-border rounded-sm border border-border">
      {rows.map((row) => {
        const opType = translateOpType(row.type);
        const time = formatRelative(now - row.at);
        const subject = row.subject === null ? null : keepNumbersWhole(row.subject);
        const refill = refillOf?.(row) ?? null;
        const { ticketId } = row;
        return (
          <li key={row.opId} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="text-body text-text">
                {held ? opType : translateRejection(row.rejectionCode, row.rejectionReason)}
              </span>
              <span className="text-small text-text-muted">
                {held
                  ? [...(subject === null ? [] : [subject]), time].join(' · ')
                  : subject === null
                    ? t('sync.rejected.opMeta', { opType, time })
                    : t('sync.rejected.opMetaSubject', { opType, subject, time })}
              </span>
            </div>
            {refill !== null ? (
              <RefillAction row={row} refill={refill} lead={row.opId === leads} />
            ) : ticketId === undefined || onOpenTicket === undefined ? null : (
              <Button
                label={t('sync.rejected.openTicket')}
                size="sm"
                onClick={() => onOpenTicket(ticketId)}
                data-testid={`desktop.sync.ticket.${row.opId}`}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** "Isi lagi": the form filled in as it was, or why it cannot be. */
function RefillAction({
  row,
  refill,
  lead,
}: {
  readonly row: RejectedOpRow;
  readonly refill: () => Promise<boolean>;
  readonly lead: boolean;
}): React.JSX.Element {
  const { gone, busy, press } = useRefill(refill);
  return gone ? (
    <span className="basis-full text-small text-text">{t('sync.rejected.refillGone')}</span>
  ) : (
    <Button
      label={t('sync.rejected.refill')}
      size="sm"
      variant={lead ? 'primary' : 'secondary'}
      busy={busy}
      onClick={press}
      data-testid={`desktop.sync.refill.${row.opId}`}
    />
  );
}
