/**
 * Letting go of work Tanya AI filled in: a card still to be saved has a quiet way to say it is not
 * wanted, whatever its kind. The conversation around the card asks first, and says what that does.
 */
import { t } from '@bolusi/i18n';
import { createContext, useCallback, useContext, useState } from 'react';

import type { DraftEnd } from './draft.js';

/** Why letting go of a draft did not reach the server. */
export type DraftDropFailure = 'offline' | 'failed';

export interface DraftDrop {
  /** Asks whether to close the draft the card is of. */
  readonly ask: () => void;
  /** It was closed here and is open again: the server was not told. */
  readonly failure: DraftDropFailure | null;
}

/** Null where there is nothing to close the draft in. */
export const DraftDropContext = createContext<DraftDrop | null>(null);

/** Which card of an answer this is, from 1: only the first has the filled button. */
export const DraftPlaceContext = createContext({ at: 1, of: 1 });

/** "1 dari 2 · Biaya toko · belum disimpan": numbered only where an answer filled in several. */
export function useDraftTitle(title: string): string {
  const { at, of } = useContext(DraftPlaceContext);
  return of === 1 ? title : t('auth.assistant.draftOf', { at, of, title });
}

export interface DraftEnds {
  readonly endOf: (turnId: string | null) => DraftEnd | undefined;
  /** What the card of an answer needs to be let go of. */
  readonly dropOf: (turnId: string) => DraftDrop;
  /** The answer whose draft the person is asked about; null when none is. */
  readonly asked: string | null;
  readonly keep: () => void;
  readonly drop: () => void;
}

/** Which drafts of a conversation are over: by its answers (`ended`), or closed here just now. */
export function useDraftEnds(
  ended: ReadonlyMap<string, DraftEnd>,
  save: (turnId: string) => Promise<'dropped' | DraftDropFailure>,
): DraftEnds {
  const [asked, setAsked] = useState<string | null>(null);
  /** What came of each draft closed here: a card is closed while the server is told. */
  const [closed, setClosed] = useState<ReadonlyMap<string, 'dropped' | DraftDropFailure>>(
    new Map(),
  );
  const drop = useCallback(() => {
    if (asked === null) return;
    const put = (how: 'dropped' | DraftDropFailure): void =>
      setClosed((before) => new Map(before).set(asked, how));
    setAsked(null);
    put('dropped');
    save(asked).then(put, () => put('failed'));
  }, [asked, save]);
  const keep = useCallback(() => setAsked(null), []);
  const endOf = useCallback(
    (turnId: string | null): DraftEnd | undefined =>
      turnId === null
        ? undefined
        : (ended.get(turnId) ?? (closed.get(turnId) === 'dropped' ? 'dropped' : undefined)),
    [closed, ended],
  );
  const dropOf = useCallback(
    (turnId: string): DraftDrop => {
      const how = closed.get(turnId);
      return {
        ask: () => setAsked(turnId),
        failure: how === undefined || how === 'dropped' ? null : how,
      };
    },
    [closed],
  );
  return { endOf, dropOf, asked, keep, drop };
}
