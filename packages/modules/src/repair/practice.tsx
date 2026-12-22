/**
 * "Latihan": the real screens over a made-up store that lives only in memory. It is built with no
 * database, key or connection, so nothing done in it can reach the store's stock, money, customers
 * or reports; and while it is open nothing leaves the app either (shared/outside.ts).
 */
import { PAY_PERMISSION } from '../pay/constants.js';
import { heldInPractice, holdOutside, type HeldOutside } from '../shared/outside.js';

import { useEffect, useState } from 'react';

import { DEMO_REPAIR_ROLES, demoRepairRuntime, type DemoRepairRole } from './demo.js';
import type { RepairKey } from './i18n.js';
import { PRACTICE_PHOTO } from './practice-photo.js';
import type { RepairPrinting, RepairRuntime } from './runtime.js';
import type { StartTask } from './start.js';

/** How long the bar says what practice held back. */
const HELD_SAID_MS = 5_000;

export const PRACTICE_STORE_NAME = 'Toko Latihan';

/** What the practice bar says was held back. */
const HELD_KEY: Readonly<Record<HeldOutside, RepairKey>> = {
  message: 'repair.practice.notSent',
  print: 'repair.practice.notPrinted',
};

export interface Practice {
  readonly runtime: RepairRuntime;
  /** Who the made-up store knows this person as. */
  readonly userId: string;
  /** What was just held back, for the bar; else what practice is. */
  readonly said: RepairKey;
  /** `said` is news, not the standing line. */
  readonly held: boolean;
}

/** A made-up colleague's name; the person practising goes by their own. */
export function practiceNameOf(
  practisingAs: string,
  name: string,
): (userId: string) => string | null {
  return (userId) =>
    userId === practisingAs
      ? name
      : (Object.values(DEMO_REPAIR_ROLES).find((person) => person.userId === userId)?.name ?? null);
}

/** What opened a practice: the jobs on this person's Mulai, and what their role lets them do. */
export interface PracticeStart {
  readonly tasks: readonly StartTask[];
  readonly hasPermission: (permission: string) => boolean;
}

/** Whoever only repairs practises at the bench, whoever does both as the one who does both. */
function practiceRole(tasks: readonly StartTask[]): DemoRepairRole {
  if (!tasks.includes('work')) return 'counter';
  return tasks.length === 1 ? 'technician' : 'manager';
}

/** Printing that says it did, with no paper used and no printer needed. */
function heldPrinting(printing: RepairPrinting): RepairPrinting {
  const hold = (): Promise<'done'> => {
    heldInPractice('print');
    return Promise.resolve('done');
  };
  return {
    storeName: () => Promise.resolve(PRACTICE_STORE_NAME),
    readPaper: printing.readPaper,
    writePaper: printing.writePaper,
    imageDataUri: () => Promise.resolve(null),
    output: hold,
    receipt: { width: () => Promise.resolve(58), print: hold },
  };
}

/** The made-up store with the places and jobs this person has in the real one, fresh each time. */
export function practiceRuntime(
  { tasks, hasPermission }: PracticeStart,
  now: number,
): RepairRuntime {
  const demo = demoRepairRuntime(practiceRole(tasks), {
    now,
    offers: (permission) =>
      hasPermission(permission) &&
      // Absen and the person's own pay are about them, not about a job to learn.
      permission !== PAY_PERMISSION.own &&
      permission !== PAY_PERMISSION.clock,
  });
  return {
    ...demo,
    // Photos and signatures are taken for them: no camera, no file, no paired phone.
    loadThumbnail: () => Promise.resolve({ kind: 'ready', uri: PRACTICE_PHOTO }),
    // No customer page exists for a made-up servisan, so nothing links to one.
    statusSite: null,
    printing: demo.printing === undefined ? undefined : heldPrinting(demo.printing),
    sharePhoto: () => {
      heldInPractice('message');
      return Promise.resolve('done');
    },
    saveFile: undefined,
  };
}

/** One practice, from opening it to leaving it. */
export function usePractice(start: PracticeStart, clock: () => number): Practice {
  // Built once: a practice keeps its store until it is left.
  const [runtime] = useState(() => practiceRuntime(start, clock()));
  const [held, setHeld] = useState<{ readonly what: HeldOutside } | null>(null);
  useEffect(() => holdOutside((what) => setHeld({ what })), []);
  useEffect(() => {
    if (held === null) return undefined;
    const timer = setTimeout(() => setHeld(null), HELD_SAID_MS);
    return () => clearTimeout(timer);
  }, [held]);
  return {
    runtime,
    userId: DEMO_REPAIR_ROLES[practiceRole(start.tasks)].userId,
    said: held === null ? 'repair.practice.safe' : HELD_KEY[held.what],
    held: held !== null,
  };
}
