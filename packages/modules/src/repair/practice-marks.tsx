/**
 * What is noted of Latihan: the lessons each person has done, and whether they put it off when it was
 * offered. The one thing practising saves in the real store, and only about the person.
 */
import { PRACTICE_LATER } from '@bolusi/core';
import { useCallback, useEffect, useMemo, useState } from 'react';

import type { ConflictsPort } from '../money/count-changes.js';
import { MONEY_PERMISSION } from '../money/constants.js';
import { SALES_PERMISSION } from '../sales/constants.js';
import type { Lesson } from './lesson.js';
import { lessonsFor } from './lessons.js';
import { useRepairRuntime } from './runtime.js';
import { startTasks } from './start.js';

/** The platform's records, which keep the marks beside the person's language. */
export type PracticePort = ConflictsPort | undefined;

/** Everyone's marks this person may see, by person; null until read, or where nothing keeps them. */
function useMarks(port: PracticePort): ReadonlyMap<string, ReadonlySet<string>> | null {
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
  }, [port]);
  return marks;
}

const NONE: ReadonlySet<string> = new Set();

/** The lessons this person has done, on any device, and how one more is noted. */
export function useMyPractice(port: PracticePort): {
  readonly done: ReadonlySet<string>;
  readonly note: (lesson: Lesson) => void;
} {
  const kept = useMarks(port);
  const [now, setNow] = useState<ReadonlySet<string>>(NONE);
  const before = port === undefined ? undefined : kept?.get(port.userId);
  const done = useMemo(() => new Set([...(before ?? NONE), ...now]), [before, now]);
  const note = useCallback(
    ({ id }: Lesson) => {
      setNow((ids) => new Set(ids).add(id));
      // Done again changes nothing, so it is not recorded again.
      if (before?.has(id) !== true) mark(port, id);
    },
    [port, before],
  );
  return { done, note };
}

/** Left unsaved where it cannot be: the lesson is still done, and doing it again notes it. */
function mark(port: PracticePort, what: string): void {
  void port?.run('markPractice', { mark: what }).catch(() => undefined);
}

/** Whether to offer Latihan: once to each person, until they start it or say later. */
export function usePracticeOffer(): { readonly offered: boolean; readonly answered: () => void } {
  const { conflicts: port } = useRepairRuntime();
  const marks = useMarks(port);
  const [answer, setAnswer] = useState(false);
  return {
    offered: !answer && port !== undefined && marks !== null && !marks.has(port.userId),
    answered: () => {
      setAnswer(true);
      mark(port, PRACTICE_LATER);
    },
  };
}

/** A colleague's lessons, for Karyawan: those of what they may do, done and still to do. */
export function usePracticeProgress(
  userId: string,
): { readonly done: readonly Lesson[]; readonly left: readonly Lesson[] } | null {
  const runtime = useRepairRuntime();
  const marks = useMarks(runtime.conflicts);
  if (marks === null) return null;
  const hasPermission = (permission: string): boolean =>
    runtime.colleagueHasPermission(userId, permission);
  const lessons = lessonsFor({
    tasks: startTasks({
      hasPermission,
      servisan: true,
      sells: hasPermission(SALES_PERMISSION.sell),
      countsDrawer: hasPermission(MONEY_PERMISSION.countCash),
    }),
    hasPermission,
  });
  if (lessons.length === 0) return null;
  const mine = marks.get(userId) ?? NONE;
  return {
    done: lessons.filter(({ id }) => mine.has(id)),
    left: lessons.filter(({ id }) => !mine.has(id)),
  };
}
