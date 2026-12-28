// Photos of paper being read by the server's AI (docs/ai.md), for every screen that fills a form
// from paper: each page is asked about every few seconds while the server does not have its photo
// yet (still uploading, or no connection), then says where it stands. Asking is what sends the photo
// (device `sendForReading`), so a form need not have saved it first. The server keeps each
// reading, so asking again never pays twice.
import type { ThumbnailRef } from '@bolusi/schemas';
import { useCallback, useEffect, useRef, useState } from 'react';

import type { PaperPageStage, PaperReadOutcome } from './paper-read.js';

/** How often a photo is asked about while the server does not have it yet. */
export const PAPER_POLL_MS = 5_000;
/** How many times before the screen says the photo is still not sent, and offers to ask again. */
export const PAPER_POLLS = 24;
/** How many times before a photo counts as held up: the first asks only start its upload. */
export const PAPER_POLLS_HELD_UP = 3;

export type { PaperPageStage, PaperReadOutcome } from './paper-read.js';

export interface PaperPage<R> {
  readonly mediaId: string;
  readonly ref: ThumbnailRef;
  readonly stage: PaperPageStage;
  readonly result: R | null;
  /** While it is being read: the photo is slow to reach the server, or the server cannot be reached. */
  readonly unsent?: boolean;
}

export interface PaperPages<R> {
  /** In the order they were taken. */
  readonly pages: readonly PaperPage<R>[];
  /** Add a photo and start reading it; a photo already here is read once. */
  readonly add: (mediaId: string, ref: ThumbnailRef) => void;
  /** Ask again about the pages not read yet. */
  readonly again: () => void;
  /** Stop waiting for the pages still being read: they count as not read yet, to ask again later. */
  readonly stopWaiting: () => void;
  /** Take a page away, its reading with it. */
  readonly remove: (mediaId: string) => void;
}

export function usePaperPages<R>(
  read: ((mediaId: string) => Promise<PaperReadOutcome<R>>) | undefined,
  isEmpty: (result: R) => boolean,
): PaperPages<R> {
  const [pages, setPages] = useState<readonly PaperPage<R>[]>([]);
  const asking = useRef(
    new Map<
      string,
      /** `unsent`: the server last said it has no such photo yet, or could not be reached. */
      { token: number; timer: ReturnType<typeof setTimeout> | null; unsent: boolean }
    >(),
  );
  const nextToken = useRef(0);
  const empty = useRef(isEmpty);
  empty.current = isEmpty;
  const setStage = (
    mediaId: string,
    stage: PaperPageStage,
    result: R | null = null,
    unsent = false,
  ) =>
    setPages((now) =>
      now.map((page) => (page.mediaId === mediaId ? { ...page, stage, result, unsent } : page)),
    );

  const ask = useCallback(
    (mediaId: string) => {
      if (read === undefined) return;
      const before = asking.current.get(mediaId);
      if (before?.timer != null) clearTimeout(before.timer);
      const token = (nextToken.current += 1);
      asking.current.set(mediaId, { token, timer: null, unsent: before?.unsent ?? false });
      setStage(mediaId, 'reading');
      const once = async (left: number): Promise<void> => {
        let outcome: PaperReadOutcome<R>;
        try {
          outcome = await read(mediaId);
        } catch {
          outcome = { kind: 'notYet' };
        }
        if (asking.current.get(mediaId)?.token !== token) return;
        if (outcome.kind === 'notYet' && left > 1) {
          asking.current.set(mediaId, {
            token,
            unsent: true,
            timer: setTimeout(() => void once(left - 1), PAPER_POLL_MS),
          });
          setStage(mediaId, 'reading', null, left <= PAPER_POLLS - PAPER_POLLS_HELD_UP + 1);
          return;
        }
        asking.current.delete(mediaId);
        if (outcome.kind === 'notYet') {
          setStage(mediaId, 'later');
          return;
        }
        if (outcome.kind !== 'read') setStage(mediaId, outcome.kind);
        else if (empty.current(outcome.result)) setStage(mediaId, 'empty');
        else setStage(mediaId, 'read', outcome.result);
      };
      void once(PAPER_POLLS);
    },
    [read],
  );

  // Nothing is asked while the screen is gone or the PC's idle lock hides it; back in sight, the
  // pages still being read are asked about again.
  const askRef = useRef(ask);
  askRef.current = ask;
  useEffect(() => {
    const waiting = asking.current;
    for (const mediaId of [...waiting.keys()]) askRef.current(mediaId);
    return () => {
      for (const [mediaId, { timer, unsent }] of waiting) {
        if (timer !== null) clearTimeout(timer);
        waiting.set(mediaId, { token: 0, timer: null, unsent });
      }
    };
  }, []);

  const add = useCallback(
    (mediaId: string, ref: ThumbnailRef) => {
      setPages((now) =>
        now.some((page) => page.mediaId === mediaId)
          ? now
          : [...now, { mediaId, ref, stage: 'reading', result: null }],
      );
      ask(mediaId);
    },
    [ask],
  );

  const again = (): void => {
    for (const page of pages) {
      if (page.stage === 'later' || page.stage === 'stopped' || page.stage === 'unavailable') {
        ask(page.mediaId);
      }
    }
  };

  const forget = (mediaId: string): void => {
    const asked = asking.current.get(mediaId);
    if (asked?.timer != null) clearTimeout(asked.timer);
    asking.current.delete(mediaId);
  };

  const stopWaiting = (): void => {
    for (const page of pages) {
      if (page.stage !== 'reading') continue;
      const unsent = asking.current.get(page.mediaId)?.unsent === true;
      forget(page.mediaId);
      setStage(page.mediaId, unsent ? 'later' : 'stopped');
    }
  };

  const remove = (mediaId: string): void => {
    forget(mediaId);
    setPages((now) => now.filter((page) => page.mediaId !== mediaId));
  };

  return { pages, add, again, stopWaiting, remove };
}
