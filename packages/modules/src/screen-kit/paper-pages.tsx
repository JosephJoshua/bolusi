// Photos of paper being read by the server's AI (docs/ai.md), for every screen that fills a form
// from paper: each page is asked about every few seconds while the server does not have its photo
// yet (still uploading, or no connection), then says where it stands. The server keeps each
// reading, so asking again never pays twice.
import type { ThumbnailRef } from '@bolusi/schemas';
import { useCallback, useEffect, useRef, useState } from 'react';

/** How often a photo is asked about while the server does not have it yet. */
export const PAPER_POLL_MS = 5_000;
/** How many times before the screen says the photo will be read once the device is online. */
export const PAPER_POLLS = 24;

/** What asking the server to read one photo came to. */
export type PaperReadOutcome<R> =
  | { readonly kind: 'read'; readonly result: R }
  | { readonly kind: 'notYet' }
  | { readonly kind: 'budget' }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'denied' };

/** Where one page's reading stands. */
export type PaperPageStage =
  | 'reading'
  | 'read'
  /** The model found nothing to read: not this paper, or too unclear. */
  | 'empty'
  /** The server has not got the photo in the wait: to read again later. */
  | 'later'
  | 'budget'
  | 'unavailable'
  | 'denied';

export interface PaperPage<R> {
  readonly mediaId: string;
  readonly ref: ThumbnailRef;
  readonly stage: PaperPageStage;
  readonly result: R | null;
}

export interface PaperPages<R> {
  /** In the order they were taken. */
  readonly pages: readonly PaperPage<R>[];
  /** Add a photo and start reading it; a photo already here is read once. */
  readonly add: (mediaId: string, ref: ThumbnailRef) => void;
  /** Ask again about the pages not read yet. */
  readonly again: () => void;
  /** Take a page away, its reading with it. */
  readonly remove: (mediaId: string) => void;
}

export function usePaperPages<R>(
  read: ((mediaId: string) => Promise<PaperReadOutcome<R>>) | undefined,
  isEmpty: (result: R) => boolean,
): PaperPages<R> {
  const [pages, setPages] = useState<readonly PaperPage<R>[]>([]);
  const asking = useRef(
    new Map<string, { token: number; timer: ReturnType<typeof setTimeout> | null }>(),
  );
  const nextToken = useRef(0);
  const empty = useRef(isEmpty);
  empty.current = isEmpty;
  useEffect(
    () => () => {
      for (const ask of asking.current.values()) if (ask.timer !== null) clearTimeout(ask.timer);
      asking.current.clear();
    },
    [],
  );

  const setStage = (mediaId: string, stage: PaperPageStage, result: R | null = null) =>
    setPages((now) =>
      now.map((page) => (page.mediaId === mediaId ? { ...page, stage, result } : page)),
    );

  const ask = useCallback(
    (mediaId: string) => {
      if (read === undefined) return;
      const before = asking.current.get(mediaId);
      if (before?.timer != null) clearTimeout(before.timer);
      const token = (nextToken.current += 1);
      asking.current.set(mediaId, { token, timer: null });
      setStage(mediaId, 'reading');
      const once = async (left: number): Promise<void> => {
        let outcome: PaperReadOutcome<R>;
        try {
          outcome = await read(mediaId);
        } catch {
          outcome = { kind: 'notYet' };
        }
        if (asking.current.get(mediaId)?.token !== token) return;
        if (outcome.kind === 'notYet') {
          if (left <= 1) setStage(mediaId, 'later');
          else {
            asking.current.set(mediaId, {
              token,
              timer: setTimeout(() => void once(left - 1), PAPER_POLL_MS),
            });
          }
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
      if (page.stage === 'later' || page.stage === 'unavailable') ask(page.mediaId);
    }
  };

  const remove = (mediaId: string): void => {
    const asked = asking.current.get(mediaId);
    if (asked?.timer != null) clearTimeout(asked.timer);
    asking.current.delete(mediaId);
    setPages((now) => now.filter((page) => page.mediaId !== mediaId));
  };

  return { pages, add, again, remove };
}
