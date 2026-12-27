/**
 * What is noted of Latihan: the lessons each person has done, and whether they put it off when it was
 * offered. The one thing practising saves in the real store, and only about the person.
 */
import { PRACTICE_LATER, PRACTICE_LATER_OWN_PHONE } from '@bolusi/core';
import { useCallback, useEffect, useMemo, useState } from 'react';

import type { ConflictsPort } from '../money/count-changes.js';
import { MONEY_PERMISSION } from '../money/constants.js';
import { receivesGoods } from '../purchasing/constants.js';
import { SALES_PERMISSION } from '../sales/constants.js';
import { forOwnPhone, type Lesson } from './lesson.js';
import { lessonsFor, lessonsHere } from './lessons.js';
import { useRepairRuntime } from './runtime.js';
import { startTasks, type PracticeStart } from './start.js';

/** The platform's records, which keep the marks beside the person's language. */
export type PracticePort = ConflictsPort | undefined;

/** Everyone's marks this person may see, by person; null until read, or where nothing keeps them. */
function useMarks(port: PracticePort, reads = 0): ReadonlyMap<string, ReadonlySet<string>> | null {
  const [marks, setMarks] = useState<ReadonlyMap<string, ReadonlySet<string>> | null>(null);
  useEffect(() => {
    if (port === undefined) return undefined;
    let left = false;
    port.query('practiceMarks', {}).then(
      ({ rows }) => {
        const read = new Map<string, Set<string>>();
        for (const { userId, mark } of rows) {
          read.set(userId, (read.get(userId) ?? new Set()).add(mark));
        }
        if (!left) setMarks(read);
      },
      // Nobody is kept from their work, or from practising, by a mark that cannot be read.
      () => undefined,
    );
    return () => {
      left = true;
    };
  }, [port, reads]);
  return marks;
}

const NONE: ReadonlySet<string> = new Set();

/** The lessons this person has done, on any device, and how one more is noted. */
export function useMyPractice(port: PracticePort): {
  readonly done: ReadonlySet<string>;
  /** The marks were read, so what is not in `done` is not done. */
  readonly read: boolean;
  readonly note: (lesson: { readonly id: string }) => void;
} {
  const kept = useMarks(port);
  const [now, setNow] = useState<ReadonlySet<string>>(NONE);
  const before = port === undefined ? undefined : kept?.get(port.userId);
  const done = useMemo(() => new Set([...(before ?? NONE), ...now]), [before, now]);
  const note = useCallback(
    ({ id }: { readonly id: string }) => {
      setNow((ids) => new Set(ids).add(id));
      // Also when it was done before: it may have been started over since that was read.
      mark(port, id);
    },
    [port],
  );
  return { done, read: kept !== null, note };
}

/** Left unsaved where it cannot be: the lesson is still done, and doing it again notes it. */
function mark(port: PracticePort, what: string): void {
  void port?.run('markPractice', { mark: what }).catch(() => undefined);
}

/**
 * The lesson Latihan is offered with, or null for no offer: once to each person on the store's devices
 * and once on their own phone. At the store not to someone who has already begun on its work.
 */
export function practiceOffer(start: PracticeStart, mine: ReadonlySet<string>): Lesson | null {
  if (mine.has(laterOn(start))) return null;
  const { here } = lessonsHere(start);
  // Absen is learned on either, so having done it is no beginning on the counter's work, nor on what
  // they do on their own phone.
  const counter = here.filter((lesson) => !forOwnPhone(lesson));
  const work = start.ownPhone ? [] : counter.length === 0 ? here : counter;
  if (work.some(({ id }) => mine.has(id))) return null;
  return here.find(({ id }) => !mine.has(id)) ?? null;
}

const laterOn = ({ ownPhone }: PracticeStart): string =>
  ownPhone ? PRACTICE_LATER_OWN_PHONE : PRACTICE_LATER;

export function usePracticeOffer(start: PracticeStart): {
  readonly first: Lesson | null;
  readonly answered: () => void;
} {
  const { conflicts: port } = useRepairRuntime();
  const marks = useMarks(port);
  const [answer, setAnswer] = useState(false);
  return {
    first:
      answer || port === undefined || marks === null
        ? null
        : practiceOffer(start, marks.get(port.userId) ?? NONE),
    answered: () => {
      setAnswer(true);
      mark(port, laterOn(start));
    },
  };
}

/** A colleague's lessons, for Karyawan: those of what they may do, done and still to do. */
export function usePracticeProgress(userId: string): {
  readonly done: readonly Lesson[];
  readonly left: readonly Lesson[];
  /** Starts it over and offers it to them again; null while it is as new to them. */
  readonly restart: ((onDone: () => void) => void) | null;
  /** The last restart was not saved. */
  readonly failed: boolean;
} | null {
  const runtime = useRepairRuntime();
  const { conflicts: port } = runtime;
  const [reads, setReads] = useState(0);
  const [failed, setFailed] = useState(false);
  const marks = useMarks(port, reads);
  if (marks === null) return null;
  const hasPermission = (permission: string): boolean =>
    runtime.colleagueHasPermission(userId, permission);
  const lessons = lessonsFor({
    tasks: startTasks({
      hasPermission,
      servisan: true,
      sells: hasPermission(SALES_PERMISSION.sell),
      receivesGoods: receivesGoods({ hasPermission }, { hasPermission }),
      countsDrawer: hasPermission(MONEY_PERMISSION.countCash),
    }),
    hasPermission,
    chats: true,
  });
  if (lessons.length === 0) return null;
  const mine = marks.get(userId) ?? NONE;
  return {
    done: lessons.filter(({ id }) => mine.has(id)),
    left: lessons.filter(({ id }) => !mine.has(id)),
    restart:
      port === undefined || mine.size === 0
        ? null
        : (onDone) => {
            setFailed(false);
            void port.run('restartPractice', { userId }).then(
              () => {
                setReads((count) => count + 1);
                onDone();
              },
              () => setFailed(true),
            );
          },
    failed,
  };
}
