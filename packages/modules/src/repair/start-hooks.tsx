// What Mulai shows, the same on the phone and the PC: the servisan to repair now, how many wait to be
// collected, and whether the cash drawer waits to be opened or closed. Each app only lays it out.
import { formatDayTimeInText, keepNumbersWhole } from '@bolusi/i18n';

import { useState } from 'react';

import { drawerState, drawerTasks } from '../money/drawer-shift.js';
import { useCashDrawer } from '../money/drawers.js';
import { useMoneyQuery } from '../money/runtime.js';
import { countArrivals } from '../purchasing/arrivals.js';
import { useTick } from '../screen-kit/index.js';
import {
  boardFilter,
  customerWaits,
  lateDays,
  OVERDUE_KEY,
  UNCOLLECTED_REFRESH_MS,
} from './flows.js';
import { tn, type RepairKey } from './i18n.js';
import { useNextTicket } from './queue-hooks.js';
import type { TicketSummaryRow } from './queries.js';
import { useRepairQuery } from './runtime.js';
import { workNowFilter, type StartJob } from './start.js';

/** Each job's name and what it is for, in the words of the shop. */
export const START_JOB_KEYS: Readonly<
  Record<StartJob, { readonly label: RepairKey; readonly hint: RepairKey }>
> = {
  receive: { label: 'repair.start.receive', hint: 'repair.start.receiveHint' },
  handover: { label: 'repair.start.handover', hint: 'repair.start.handoverHint' },
  sell: { label: 'repair.start.sell', hint: 'repair.start.sellHint' },
  arrived: { label: 'repair.start.arrived', hint: 'repair.start.arrivedHint' },
  closeKas: { label: 'repair.start.closeKas', hint: 'repair.start.closeKasHint' },
};

/** "Halo, Siti": the first name alone, as colleagues call each other. */
export function startGreeting(name: string): string {
  return tn('repair.start.greeting', { name: name.trim().split(/\s+/)[0] ?? '' });
}

/** The phone a servisan is about, colour last, as the bench looks for it on the shelf. */
export function startDevice(
  row: Pick<TicketSummaryRow, 'deviceBrand' | 'deviceModel' | 'deviceColor'>,
): string {
  return keepNumbersWhole(
    [row.deviceBrand, row.deviceModel, row.deviceColor].filter((part) => part !== '').join(' '),
  );
}

export interface StartWork {
  /** The servisan to repair now; null when none is theirs that the bench can move. */
  readonly now: TicketSummaryRow | null;
  /** Everything in their hands, waiting for parts too. */
  readonly mine: number;
  /** Why it comes first, or when it was promised. Null without either. */
  readonly due: StartDue | null;
}

export interface StartDue {
  /** `overdue` is a promised time that has passed. */
  readonly kind: 'waiting' | 'late' | 'overdue' | 'promised';
  readonly text: string;
}

/** The technician's half of Mulai. `onOpen` shows a servisan just taken. */
export function useStartWork(now: () => number, onOpen: (ticketId: string) => void) {
  const hour = useTick(UNCOLLECTED_REFRESH_MS);
  const [reload, setReload] = useState(0);
  const query = useRepairQuery(
    async (rt): Promise<StartWork> => {
      const [work, mine, late] = await Promise.all([
        rt.query('listTickets', { filter: workNowFilter(rt.userId), sort: 'queue.asc', limit: 1 }),
        rt.query('countTickets', { filter: boardFilter('mine', rt.userId, 0) }),
        rt.query('lateDays', {}),
      ]);
      const first = work.rows[0] ?? null;
      return {
        now: first,
        mine: mine.rows[0]?.count ?? 0,
        due: first === null ? null : dueOf(first, late.rows[0]!.days, now()),
      };
    },
    `start:work:${String(hour)}:${String(reload)}`,
  );
  return { query, retry: () => setReload((n) => n + 1), next: useNextTicket(onOpen) };
}

/** What presses most: the customer in the shop, then a servisan gone late, then the promised time. */
export function dueOf(row: TicketSummaryRow, lateLimit: number, now: number): StartDue | null {
  if (customerWaits(row)) return { kind: 'waiting', text: tn('repair.board.waiting') };
  const late = lateDays(row, lateLimit, now);
  if (late !== null) return { kind: 'late', text: tn(OVERDUE_KEY.late, { days: late }) };
  if (row.estimatedReadyAt === null) return null;
  return {
    kind: row.estimatedReadyAt < now ? 'overdue' : 'promised',
    text: tn('repair.slip.readyBy', { date: formatDayTimeInText(row.estimatedReadyAt, now) }),
  };
}

/** How many phones wait to be collected; null while it loads. */
export function useReadyToCollect(): number | null {
  const query = useRepairQuery(
    async (rt) =>
      (await rt.query('countTickets', { filter: boardFilter('pickup', rt.userId, 0) })).rows[0]
        ?.count ?? 0,
    'start:pickup',
  );
  return query.status === 'ready' ? query.data : null;
}

/** How many deliveries the store waits for; null while it loads. */
export function useExpectedArrivals(): number | null {
  const query = useRepairQuery(
    async ({ purchasing, inventory }) =>
      purchasing === undefined || inventory === undefined
        ? 0
        : countArrivals(purchasing, inventory),
    'start:arrivals',
  );
  return query.status === 'ready' ? query.data : null;
}

export interface DrawerTile {
  /** "Buka kas" until the day is opened or cash went through, "Tutup kas" from then on. */
  readonly label: RepairKey;
  /** When the drawer was closed today; null while there is still a count to come. */
  readonly closedAt: number | null;
}

/** What this device's drawer waits for today. Under a money runtime. */
export function useDrawerTile(now: () => number): DrawerTile {
  // Read again each hour, so a page left open overnight asks for the new day's count.
  const hour = useTick(UNCOLLECTED_REFRESH_MS);
  const { ref } = useCashDrawer();
  const query = useMoneyQuery(
    async (rt) => (await rt.query('cashDrawer', { drawer: ref, counts: 1 })).rows[0] ?? null,
    `start:drawer:${ref}:${String(hour)}`,
  );
  const state =
    query.status === 'ready' && query.data !== null ? drawerState(query.data, now()) : null;
  return {
    label:
      state !== null && drawerTasks(state).lead === 'open'
        ? 'repair.start.openKas'
        : 'repair.start.closeKas',
    closedAt: state?.kind === 'closed' ? state.at : null,
  };
}
