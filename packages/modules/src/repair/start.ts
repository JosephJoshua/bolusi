// "Mulai", where a Kasir's or Teknisi's day starts: the few jobs they do, in shop words. Which jobs
// follows from what the person may do, so a made role gets its own; both apps draw the same list.
import { LATE_OUTCOMES, REPAIR_PERMISSION } from './constants.js';
import { boardFilter } from './flows.js';
import type { LearnPage } from './learn-pages.js';
import type { LessonId } from './lesson.js';
import type { ListTicketsInput } from './queries.js';

/**
 * - `work`: the servisan to repair now, and taking the next one.
 * - `receive`: Terima HP. `handover`: Serahkan HP. `sell`: Jual barang. `arrived`: Barang datang.
 * - `closeKas`: Tutup kas.
 */
export type StartTask = 'work' | 'receive' | 'handover' | 'sell' | 'arrived' | 'closeKas';

/** A job that is one press: everything but the technician's own work, which shows the servisan. */
export type StartJob = Exclude<StartTask, 'work'>;

/**
 * The jobs on Mulai, in the order they show; none for someone whose only job is one press away
 * already, where a page of one button would only be in the way.
 */
export function startTasks({
  hasPermission,
  servisan,
  sells,
  receivesGoods,
  countsDrawer,
}: {
  readonly hasPermission: (permissionId: string) => boolean;
  /** The store takes servisan (a Gudang does not). */
  readonly servisan: boolean;
  /** Jual is open to them. */
  readonly sells: boolean;
  /** They count in what suppliers and other stores send. */
  readonly receivesGoods: boolean;
  /** They count the store's drawer. */
  readonly countsDrawer: boolean;
}): readonly StartTask[] {
  const may = (permissionId: string): boolean => servisan && hasPermission(permissionId);
  const tasks: StartTask[] = [
    ...(may(REPAIR_PERMISSION.work) ? (['work'] as const) : []),
    ...(may(REPAIR_PERMISSION.intake) ? (['receive'] as const) : []),
    ...(may(REPAIR_PERMISSION.handover) ? (['handover'] as const) : []),
    ...(sells ? (['sell'] as const) : []),
    ...(receivesGoods ? (['arrived'] as const) : []),
    ...(countsDrawer ? (['closeKas'] as const) : []),
  ];
  return tasks.includes('work') || tasks.length > 1 ? tasks : [];
}

/** A technician's servisan the bench can move now: theirs, on the bench: not sent out, not waiting for a part. */
export function workNowFilter(userId: string): ListTicketsInput['filter'] {
  return { ...boardFilter('mine', userId, 0), outcomes: [...LATE_OUTCOMES], outside: false };
}

/** What someone does in the made-up store: the jobs on their Mulai, and what their role lets them do. */
export interface PracticeWork {
  readonly tasks: readonly StartTask[];
  readonly hasPermission: (permission: string) => boolean;
  /** Up to how much, null without a limit (`ModulePort.limitOf`). */
  readonly limitOf: (permission: string) => number | null;
}

/** What opened a practice. */
export interface PracticeStart extends PracticeWork {
  /** The staff chat is theirs to open here. */
  readonly chats: boolean;
  /** This device is the person's own phone, not one of the store's. */
  readonly ownPhone: boolean;
  /** Opened from the page a lesson is about: it opens on that lesson, and leaving goes back there. */
  readonly from?: { readonly page: LearnPage; readonly lesson: LessonId } | undefined;
}
