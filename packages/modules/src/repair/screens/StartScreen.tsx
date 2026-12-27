/**
 * StartScreen — "Mulai", the first place of a Kasir or Teknisi: the few jobs they do as large
 * buttons that say what each is for, so someone who reads little finds the one in front of them. A
 * technician sees the servisan to repair now, then the next one to take. The places stay as tabs.
 */
import { formatTime } from '@bolusi/i18n';
import {
  AppShell,
  border,
  Button,
  Card,
  Chip,
  color,
  EmptyState,
  Icon,
  type IconName,
  radius,
  size,
  space,
  Text,
  touch,
  type,
  useCoachTarget,
} from '@bolusi/ui';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { MoneyRuntimeProvider, type MoneyRuntime } from '../../money/runtime.js';
import { tn, type RepairKey } from '../i18n.js';
import type { TicketSummaryRow } from '../queries.js';
import { RepairRuntimeProvider, type RepairRuntime } from '../runtime.js';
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
import { ActionErrorBanner, QueryView, Section } from './parts.js';

const JOB_ICON: Readonly<Record<StartJob, IconName>> = {
  receive: 'receivePhone',
  handover: 'handPhone',
  sell: 'sell',
  arrived: 'unpacked',
  closeKas: 'closeKas',
};

const DUE_ICON: Readonly<Record<StartDue['kind'], IconName>> = {
  waiting: 'customer',
  late: 'warning',
  overdue: 'clock',
  promised: 'clock',
};

export interface StartScreenProps {
  readonly runtime: RepairRuntime;
  readonly money: MoneyRuntime;
  /** The jobs this person has here, from the place map. */
  readonly tasks: readonly StartTask[];
  /** Who is signed in, greeted by name. */
  readonly name: string;
  readonly now: () => number;
  readonly syncChip: ReactNode;
  readonly avatar: ReactNode;
  /** What this person should do before any job (clock in), over them; absent when nothing. */
  readonly reminder?: ReactNode;
  /** An unfinished intake waits on this device: Terima HP carries on with it. */
  readonly intakeWaiting?: boolean | undefined;
  readonly onJob: (job: StartJob) => void;
  readonly onOpenTicket: (ticketId: string) => void;
  /** Everything in the technician's hands. */
  readonly onMine: () => void;
  /** Opens Latihan; absent while practising. */
  readonly onPractice?: (() => void) | undefined;
}

const TEST_ID = 'repair.start';

export function StartScreen({ runtime, money, ...props }: StartScreenProps): React.JSX.Element {
  return (
    <RepairRuntimeProvider runtime={runtime}>
      <MoneyRuntimeProvider runtime={money}>
        <StartPage {...props} />
      </MoneyRuntimeProvider>
    </RepairRuntimeProvider>
  );
}

function StartPage({
  tasks,
  name,
  now,
  syncChip,
  avatar,
  reminder,
  intakeWaiting = false,
  onJob,
  onOpenTicket,
  onMine,
  onPractice,
}: Omit<StartScreenProps, 'runtime' | 'money'>): React.JSX.Element {
  const works = tasks.includes('work');
  const jobs = tasks.filter((task): task is StartJob => task !== 'work');
  const tiles = jobs.map((job, index) => {
    // The first job leads, unless the servisan to repair now does.
    const shared = { now, lead: !works && index === 0, onPress: () => onJob(job) };
    switch (job) {
      case 'receive':
        return (
          <JobTile key={job} {...shared} job={job}>
            {intakeWaiting ? (
              <Chip
                label={tn('repair.start.receiveWaiting')}
                icon="pending"
                tone="warning"
                testID={`${TEST_ID}.receive.waiting`}
              />
            ) : null}
          </JobTile>
        );
      case 'handover':
        return <HandoverTile key={job} {...shared} />;
      case 'arrived':
        return <ArrivedTile key={job} {...shared} />;
      case 'closeKas':
        return <CloseKasTile key={job} {...shared} />;
      case 'sell':
        return <JobTile key={job} {...shared} job={job} />;
    }
  });
  return (
    <AppShell
      title={startGreeting(name)}
      titleVariant="root"
      scrollable
      syncChip={syncChip}
      avatar={avatar}
      banner={reminder}
      testID={TEST_ID}
    >
      <View style={styles.page}>
        {works ? <Work now={now} onOpenTicket={onOpenTicket} onMine={onMine} /> : null}
        {tiles.length === 0 ? null : <Tiles>{tiles}</Tiles>}
        {onPractice === undefined ? null : (
          <Tiles>
            <Tile
              icon="practice"
              label={tn('repair.practice.title')}
              hint={tn('repair.practice.hint')}
              practice
              onPress={onPractice}
              testID={`${TEST_ID}.practice`}
            />
          </Tiles>
        )}
      </View>
    </AppShell>
  );
}

/** The jobs in rows: one to a row on a phone, two of one height side by side where two fit. */
function Tiles({ children }: { readonly children: ReactNode }): React.JSX.Element {
  return <View style={styles.tiles}>{children}</View>;
}

/** The technician's work: the servisan to repair now, then the next one to take. */
function Work({
  now,
  onOpenTicket,
  onMine,
}: Pick<StartScreenProps, 'now' | 'onOpenTicket' | 'onMine'>): React.JSX.Element {
  const { query, retry, next } = useStartWork(now, onOpenTicket);
  return (
    <QueryView query={query} onBack={retry} onRetry={retry} testID={`${TEST_ID}.work`}>
      {(work) => (
        <View style={styles.page}>
          <ActionErrorBanner
            errorCode={next.runner.errorCode}
            onDismiss={next.runner.clearError}
            testID={`${TEST_ID}.take.error`}
          />
          {work.now === null ? null : (
            <NowCard
              ticket={work.now}
              due={work.due}
              onOpen={onOpenTicket}
              testID={`${TEST_ID}.now`}
            />
          )}
          <Tiles>
            {next.next === null ? null : (
              <Tile
                icon="takeWork"
                label={tn('repair.queue.takeNext')}
                device={startDevice(next.next)}
                hint={next.next.complaint}
                lead={work.now === null}
                busy={next.runner.busy}
                onPress={next.take}
                testID={`${TEST_ID}.take`}
              />
            )}
            {work.mine > (work.now === null ? 0 : 1) ? (
              <Tile
                icon="myList"
                label={tn('repair.start.mine')}
                hint={tn('repair.start.mineCount', { count: work.mine })}
                onPress={onMine}
                testID={`${TEST_ID}.mine`}
              />
            ) : null}
          </Tiles>
          {work.now === null && next.next === null && work.mine === 0 ? (
            <EmptyState title={tn('repair.start.noWork')} testID={`${TEST_ID}.empty`} />
          ) : null}
        </View>
      )}
    </QueryView>
  );
}

/** The one servisan to repair now, with everything the bench needs to find and start it. */
function NowCard({
  ticket,
  due,
  onOpen,
  testID,
}: {
  readonly ticket: TicketSummaryRow;
  readonly due: StartDue | null;
  readonly onOpen: (ticketId: string) => void;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <Section title={tn('repair.start.workNow')} first testID={testID}>
      <Card freshId={ticket.id} testID={`${testID}.card`}>
        <Text style={styles.device}>{startDevice(ticket)}</Text>
        <Text style={styles.complaint}>{ticket.complaint}</Text>
        <View style={styles.fact}>
          <Icon name="customer" size={size.iconInline} color={color.textMuted} />
          <Text style={styles.factText}>{ticket.customerName}</Text>
        </View>
        {due === null ? null : due.kind === 'promised' ? (
          <View style={styles.fact}>
            <Icon name="clock" size={size.iconInline} color={color.textMuted} />
            <Text style={styles.factText} testID={`${testID}.due`}>
              {due.text}
            </Text>
          </View>
        ) : (
          // The same chips as on the board.
          <View style={styles.standing}>
            <Chip
              label={due.text}
              icon={DUE_ICON[due.kind]}
              tone="warning"
              testID={`${testID}.due`}
            />
          </View>
        )}
        <View style={styles.open}>
          <Button
            label={tn('repair.start.openTicket')}
            onPress={() => onOpen(ticket.id)}
            testID={`${testID}.open`}
          />
        </View>
      </Card>
    </Section>
  );
}

interface JobTileProps {
  readonly now: () => number;
  readonly lead: boolean;
  readonly onPress: () => void;
}

function JobTile({
  job,
  label,
  done = false,
  children,
  lead,
  onPress,
}: JobTileProps & {
  readonly job: StartJob;
  /** The job's name where it changes over the day; its own otherwise. */
  readonly label?: RepairKey | undefined;
  /** Done for today: how it stands says it all, so what the job is for goes. */
  readonly done?: boolean | undefined;
  readonly children?: ReactNode;
}): React.JSX.Element {
  const { label: named, hint } = START_JOB_KEYS[job];
  return (
    <Tile
      icon={JOB_ICON[job]}
      label={tn(label ?? named)}
      hint={done ? undefined : tn(hint)}
      lead={lead}
      onPress={onPress}
      testID={`${TEST_ID}.${job}`}
    >
      {children}
    </Tile>
  );
}

/** Serahkan HP, with how many phones are ready for their owners. */
function HandoverTile(props: JobTileProps): React.JSX.Element {
  const ready = useReadyToCollect();
  return (
    <JobTile {...props} job="handover">
      {ready === null || ready === 0 ? null : (
        <Chip
          label={tn('repair.start.ready', { count: ready })}
          icon="success"
          tone="success"
          testID={`${TEST_ID}.handover.ready`}
        />
      )}
    </JobTile>
  );
}

/** Barang datang, with how many deliveries are on their way. */
function ArrivedTile(props: JobTileProps): React.JSX.Element {
  const expected = useExpectedArrivals();
  return (
    <JobTile {...props} job="arrived">
      {expected === null || expected === 0 ? null : (
        <Chip
          label={tn('repair.start.expected', { count: expected })}
          icon="pending"
          tone="neutral"
          testID={`${TEST_ID}.arrived.expected`}
        />
      )}
    </JobTile>
  );
}

/** Buka kas in the morning, then Tutup kas, which says so once the drawer is closed. */
function CloseKasTile(props: JobTileProps): React.JSX.Element {
  const { label, closedAt } = useDrawerTile(props.now);
  return (
    <JobTile {...props} job="closeKas" label={label} done={closedAt !== null}>
      {closedAt === null ? null : (
        <Chip
          label={tn('repair.start.counted', { time: formatTime(closedAt) })}
          icon="success"
          tone="success"
          testID={`${TEST_ID}.closeKas.counted`}
        />
      )}
    </JobTile>
  );
}

/** One job: its picture, its name, and what it is for. The leading one is filled. */
function Tile({
  icon,
  label,
  device,
  hint,
  lead = false,
  practice = false,
  busy = false,
  onPress,
  children,
  testID,
}: {
  readonly icon: IconName;
  readonly label: string;
  /** The phone it is about, when it is about one. */
  readonly device?: string | undefined;
  readonly hint?: string | undefined;
  readonly lead?: boolean | undefined;
  /** Latihan, in the colour of the strip it opens: not one of the jobs. */
  readonly practice?: boolean | undefined;
  readonly busy?: boolean | undefined;
  readonly onPress: () => void;
  /** How it stands, as a chip under the words. */
  readonly children?: ReactNode;
  readonly testID: string;
}): React.JSX.Element {
  const coached = useCoachTarget(testID, { ready: !busy });
  return (
    <Pressable
      ref={coached}
      accessibilityRole="button"
      accessibilityState={{ busy }}
      disabled={busy}
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => [
        styles.tile,
        lead
          ? {
              backgroundColor: pressed ? color.primaryPressed : color.primary,
              borderColor: color.primary,
            }
          : {
              backgroundColor: pressed ? color.surfaceAlt : color.surface,
              borderColor: color.border,
            },
      ]}
    >
      <View
        style={[
          styles.picture,
          lead ? styles.pictureLead : null,
          practice ? styles.picturePractice : null,
        ]}
      >
        <Icon name={icon} size={size.iconTile} color={practice ? color.warning : color.primary} />
      </View>
      <View style={styles.words}>
        <Text style={[styles.label, lead ? styles.onLead : null]}>{label}</Text>
        {device === undefined ? null : (
          <Text style={[styles.tileDevice, lead ? styles.onLead : null]}>{device}</Text>
        )}
        {hint === undefined ? null : (
          <Text style={[styles.hint, lead ? styles.onLead : null]}>{hint}</Text>
        )}
        {children === undefined || children === null ? null : (
          <View style={styles.standing}>{children}</View>
        )}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  page: { gap: space.md },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
  tile: {
    // As wide as a phone's column at least, sharing the row when two of those fit.
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: size.columnMin,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.lg,
    // Tall enough for a chip under the words, so a tile with one is no taller than its neighbour.
    minHeight: size.startTile,
    padding: space.lg,
    borderRadius: radius.md,
    borderWidth: border.hairline,
  },
  picture: {
    width: touch.primary,
    height: touch.primary,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: color.infoBg,
  },
  picturePractice: { backgroundColor: color.warningBg },
  pictureLead: { backgroundColor: color.onPrimary },
  words: { flex: 1 },
  label: { ...type.heading, color: color.text },
  hint: { ...type.bodySm, color: color.textMuted },
  tileDevice: { ...type.body, color: color.text, marginTop: space.xs },
  onLead: { color: color.onPrimary },
  standing: { marginTop: space.sm, alignItems: 'flex-start' },
  device: { ...type.heading, color: color.text },
  complaint: { ...type.body, color: color.text, marginTop: space.xs },
  fact: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginTop: space.sm },
  factText: { ...type.bodySm, color: color.textMuted, flex: 1 },
  open: { marginTop: space.lg },
});
