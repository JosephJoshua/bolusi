// "Mulai" on the PC: the few jobs of a Kasir or Teknisi as large buttons, as on the phone. A
// technician sees the servisan to repair now, then the next one to take. F2 starts Terima HP here too.
import { formatTime } from '@bolusi/i18n';
import { Button, Card, Chip, PageHeader, Section, StatePanel } from '@bolusi/ui-web';
import {
  CircleCheck,
  Clock,
  GraduationCap,
  Hand,
  ListChecks,
  PackageOpen,
  ShoppingBag,
  TriangleAlert,
  UserRound,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, type ReactNode } from 'react';

import { ActionError, overlayOpen, QueryPanel } from '../../screen-kit/desktop/index.js';
import { tn, type RepairKey } from '../i18n.js';
import type { TicketSummaryRow } from '../queries.js';
import {
  START_JOB_KEYS,
  startDevice,
  startGreeting,
  useDrawerTile,
  useExpectedArrivals,
  useReadyToCollect,
  useStartWork,
  type StartDue,
} from '../start-hooks.js';
import type { StartJob, StartTask } from '../start.js';
import { CashRegister, HandPhone, ReceivePhone } from './start-icons.js';

const JOB_ICON: Readonly<Record<StartJob, LucideIcon>> = {
  receive: ReceivePhone,
  handover: HandPhone,
  sell: ShoppingBag,
  arrived: PackageOpen,
  closeKas: CashRegister,
};

const DUE_ICON: Readonly<Record<StartDue['kind'], LucideIcon>> = {
  waiting: UserRound,
  late: TriangleAlert,
  overdue: Clock,
  promised: Clock,
};

export interface StartPageProps {
  /** The jobs this person has here, from the place map. */
  readonly tasks: readonly StartTask[];
  /** Who is signed in, greeted by name. */
  readonly name: string;
  readonly now: () => number;
  /** What this person should do before any job (clock in), over them; absent when nothing. */
  readonly reminder?: ReactNode;
  /** An unfinished intake waits on this PC: Terima HP carries on with it. */
  readonly intakeWaiting: boolean;
  readonly onJob: (job: StartJob) => void;
  readonly onOpenTicket: (ticketId: string) => void;
  /** Everything in the technician's hands. */
  readonly onMine: () => void;
  /** Opens Latihan; absent while practising. */
  readonly onPractice?: (() => void) | undefined;
}

const TEST_ID = 'repair.desk.start';

export function StartPage({
  tasks,
  name,
  now,
  reminder,
  intakeWaiting,
  onJob,
  onOpenTicket,
  onMine,
  onPractice,
}: StartPageProps): React.JSX.Element {
  const works = tasks.includes('work');
  const jobs = tasks.filter((task): task is StartJob => task !== 'work');
  const receives = jobs.includes('receive');
  useEffect(() => {
    if (!receives) return;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'F2' || overlayOpen()) return;
      event.preventDefault();
      onJob('receive');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [receives, onJob]);
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid={TEST_ID}>
      <PageHeader
        title={startGreeting(name)}
        actions={
          onPractice === undefined ? undefined : (
            <Button
              label={tn('repair.practice.title')}
              icon={GraduationCap}
              variant="secondary"
              onClick={onPractice}
              data-testid={`${TEST_ID}.practice`}
            />
          )
        }
      />
      <div className="min-h-0 flex-1 scroll-pane-6 pb-6 pt-2">
        <div className="flex max-w-6xl flex-col gap-6">
          {reminder}
          {works ? <Work now={now} onOpenTicket={onOpenTicket} onMine={onMine} /> : null}
          {jobs.length === 0 ? null : (
            <div className={TILES}>
              {jobs.map((job, index) => {
                // The first job leads, unless the servisan to repair now does.
                const shared = { lead: !works && index === 0, onClick: () => onJob(job) };
                switch (job) {
                  case 'receive':
                    return (
                      <JobTile key={job} {...shared} job={job}>
                        {intakeWaiting ? (
                          <Chip
                            label={tn('repair.start.receiveWaiting')}
                            icon={Clock}
                            tone="warning"
                          />
                        ) : null}
                      </JobTile>
                    );
                  case 'handover':
                    return (
                      <JobTile key={job} {...shared} job={job}>
                        <ReadyChip />
                      </JobTile>
                    );
                  case 'arrived':
                    return (
                      <JobTile key={job} {...shared} job={job}>
                        <ExpectedChip />
                      </JobTile>
                    );
                  case 'closeKas':
                    return <CloseKasTile key={job} {...shared} now={now} />;
                  case 'sell':
                    return <JobTile key={job} {...shared} job={job} />;
                }
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export const TILES = 'grid grid-cols-[repeat(auto-fit,minmax(min(100%,24rem),1fr))] gap-4';

/** The technician's work: the servisan to repair now, then the next one to take. */
function Work({
  now,
  onOpenTicket,
  onMine,
}: Pick<StartPageProps, 'now' | 'onOpenTicket' | 'onMine'>): React.JSX.Element {
  const { query, retry, next } = useStartWork(now, onOpenTicket);
  return (
    <QueryPanel query={query} onRetry={retry}>
      {(work) => {
        const more = work.mine > (work.now === null ? 0 : 1);
        if (work.now === null && next.next === null && !more) {
          return (
            <StatePanel
              icon={Wrench}
              title={tn('repair.start.noWork')}
              testId={`${TEST_ID}.empty`}
            />
          );
        }
        return (
          <>
            <ActionError errorCode={next.runner.errorCode} onDismiss={next.runner.clearError} />
            {work.now === null ? null : (
              <NowCard ticket={work.now} due={work.due} onOpen={onOpenTicket} />
            )}
            {next.next === null && !more ? null : (
              <div className={TILES}>
                {next.next === null ? null : (
                  <Tile
                    icon={Hand}
                    label={tn('repair.queue.takeNext')}
                    device={startDevice(next.next)}
                    hint={next.next.complaint}
                    lead={work.now === null}
                    busy={next.runner.busy}
                    onClick={next.take}
                    testId={`${TEST_ID}.take`}
                  />
                )}
                {more ? (
                  <Tile
                    icon={ListChecks}
                    label={tn('repair.start.mine')}
                    hint={tn('repair.start.mineCount', { count: work.mine })}
                    onClick={onMine}
                    testId={`${TEST_ID}.mine`}
                  />
                ) : null}
              </div>
            )}
          </>
        );
      }}
    </QueryPanel>
  );
}

/** The one servisan to repair now, with everything the bench needs to find and start it. */
function NowCard({
  ticket,
  due,
  onOpen,
}: {
  readonly ticket: TicketSummaryRow;
  readonly due: StartDue | null;
  readonly onOpen: (ticketId: string) => void;
}): React.JSX.Element {
  return (
    <Section title={tn('repair.start.workNow')} testId={`${TEST_ID}.now`}>
      <Card freshId={ticket.id} className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1">
          <p className="text-title font-bold text-text">{startDevice(ticket)}</p>
          <p className="text-heading text-text">{ticket.complaint}</p>
          <p className="mt-1 flex items-center gap-2 text-body text-text-muted">
            <UserRound size={16} aria-hidden className="shrink-0" />
            {ticket.customerName}
          </p>
          {due === null ? null : due.kind === 'promised' ? (
            <p
              className="flex items-center gap-2 text-body text-text-muted"
              data-testid={`${TEST_ID}.now.due`}
            >
              <Clock size={16} aria-hidden className="shrink-0" />
              {due.text}
            </p>
          ) : (
            <span className="mt-1 self-start" data-testid={`${TEST_ID}.now.due`}>
              <Chip label={due.text} icon={DUE_ICON[due.kind]} tone="warning" />
            </span>
          )}
        </div>
        <Button
          label={tn('repair.start.openTicket')}
          variant="primary"
          size="lg"
          onClick={() => onOpen(ticket.id)}
          data-testid={`${TEST_ID}.now.open`}
        />
      </Card>
    </Section>
  );
}

/** How many phones are ready for their owners. */
function ReadyChip(): React.JSX.Element | null {
  const ready = useReadyToCollect();
  return ready === null || ready === 0 ? null : (
    <Chip label={tn('repair.start.ready', { count: ready })} icon={CircleCheck} tone="success" />
  );
}

/** How many deliveries are on their way. */
function ExpectedChip(): React.JSX.Element | null {
  const expected = useExpectedArrivals();
  return expected === null || expected === 0 ? null : (
    <Chip label={tn('repair.start.expected', { count: expected })} icon={Clock} tone="neutral" />
  );
}

/** Buka kas in the morning, then Tutup kas, which says so once the drawer is closed. */
function CloseKasTile({
  now,
  ...props
}: {
  readonly now: () => number;
  readonly lead: boolean;
  readonly onClick: () => void;
}): React.JSX.Element {
  const { label, closedAt } = useDrawerTile(now);
  return (
    <JobTile {...props} job="closeKas" label={label} done={closedAt !== null}>
      {closedAt === null ? null : (
        <Chip
          label={tn('repair.start.counted', { time: formatTime(closedAt) })}
          icon={CircleCheck}
          tone="success"
        />
      )}
    </JobTile>
  );
}

function JobTile({
  job,
  label,
  done = false,
  lead,
  onClick,
  children,
}: {
  readonly job: StartJob;
  /** The job's name where it changes over the day; its own otherwise. */
  readonly label?: RepairKey | undefined;
  /** Done for today: how it stands says it all, so what the job is for goes. */
  readonly done?: boolean | undefined;
  readonly lead: boolean;
  readonly onClick: () => void;
  readonly children?: ReactNode;
}): React.JSX.Element {
  const { label: named, hint } = START_JOB_KEYS[job];
  return (
    <Tile
      icon={JOB_ICON[job]}
      label={tn(label ?? named)}
      hint={done ? undefined : tn(hint)}
      lead={lead}
      onClick={onClick}
      testId={`${TEST_ID}.${job}`}
    >
      {children}
    </Tile>
  );
}

/** One job: its picture, its name, and what it is for. The leading one is filled. */
export function Tile({
  icon: Glyph,
  label,
  device,
  hint,
  lead = false,
  busy = false,
  wide = false,
  onClick,
  children,
  testId,
}: {
  readonly icon: LucideIcon;
  readonly label: string;
  /** The phone it is about, when it is about one. */
  readonly device?: string | undefined;
  readonly hint?: string | undefined;
  readonly lead?: boolean | undefined;
  readonly busy?: boolean | undefined;
  /** The whole row, where it has no neighbour. */
  readonly wide?: boolean | undefined;
  readonly onClick: () => void;
  /** How it stands, as a chip under the words. */
  readonly children?: ReactNode;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      data-testid={testId}
      className={`flex min-h-30 items-center gap-4 rounded-md border p-4 text-left transition-colors ${wide ? 'col-span-full ' : ''}${
        lead
          ? 'border-primary bg-primary text-on-primary hover:bg-primary-pressed'
          : 'border-border bg-surface text-text hover:bg-surface-alt'
      }`}
    >
      <span
        className={`flex size-14 shrink-0 items-center justify-center rounded-md text-primary ${
          lead ? 'bg-surface' : 'bg-info-bg'
        }`}
      >
        <Glyph size={28} aria-hidden />
      </span>
      <span className="flex min-w-0 flex-1 flex-col items-start">
        <span className="text-title font-bold">{label}</span>
        {device === undefined ? null : <span className="mt-1 text-body">{device}</span>}
        {hint === undefined ? null : (
          <span className={`text-body ${lead ? 'text-on-primary' : 'text-text-muted'}`}>
            {hint}
          </span>
        )}
        <span className="mt-2 empty:hidden">{children}</span>
      </span>
    </button>
  );
}
