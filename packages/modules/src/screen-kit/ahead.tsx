// Perkiraan uang on both apps: its figures for every store or one, counted on the server each time,
// and its settings.
import { needsApprovalPin } from '@bolusi/core';
import { t } from '@bolusi/i18n';
import { AHEAD_SAFE_MAX, type AheadSettings } from '@bolusi/schemas';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { PAYDAY_MONTH_END } from '../pay/payday.js';
import { acceptsRupiahText, parseRupiah } from '../shared/rupiah.js';
import { useLive, useOverview, type Overview } from './charts.js';
import { useLeftAs } from './left-as.js';
import { useDoneNote } from './toast.js';

type Store = { readonly id: string; readonly name: string };

export interface Ahead<O, F extends string> extends Pick<
  Overview<O, 'now', F>,
  'state' | 'storeId' | 'setStoreId' | 'reload' | 'refresh'
> {
  /** What to draw: the figures, or the last ones while counting again or after a failure. */
  readonly shown: O | null;
  readonly failed: F | null;
  /** The stores to switch between, kept while one is shown. */
  readonly stores: readonly Store[];
}

export function useAhead<O extends { readonly stores: readonly Store[] }, F extends string>(
  load: (
    storeId: string | null,
  ) => Promise<
    { readonly kind: 'listed'; readonly overview: O; readonly at: number } | { readonly kind: F }
  >,
): Ahead<O, F> {
  const { state, storeId, setStoreId, reload, refresh } = useOverview<O, 'now', F>(
    useMemo(() => (_: 'now', store: string | null) => load(store), [load]),
    'now',
    'ahead',
  );
  const [stores, setStores] = useLeftAs<readonly Store[]>('ahead.stores', []);
  useEffect(() => {
    if (storeId === null && 'overview' in state) setStores(state.overview.stores);
  }, [setStores, state, storeId]);
  return {
    state,
    storeId,
    setStoreId,
    reload,
    refresh,
    stores,
    shown: 'overview' in state ? state.overview : state.last,
    failed: state.kind === 'listed' || state.kind === 'loading' ? null : (state.kind as F),
  };
}

/** Ringkasan's card of it: the headline, read once `load` is there; null until there is one to say. */
export function useAheadHeadline<H extends { readonly tone: string }, F extends string>(
  load:
    | ((
        storeId: string | null,
      ) => Promise<
        | { readonly kind: 'listed'; readonly overview: { readonly headline: H } }
        | { readonly kind: F }
      >)
    | null,
): { readonly headline: H | null; readonly reload: () => void } {
  const [headline, setHeadline] = useState<H | null>(null);
  const live = useLive();
  const reload = useCallback(() => {
    if (load === null) return;
    // It failing is for the page to say, and leaves the last one: the cards beside it have a banner.
    void load(null).then((outcome) => {
      if (live.current && 'overview' in outcome) setHeadline(outcome.overview.headline);
    });
  }, [load, live]);
  useEffect(reload, [reload]);
  return { headline: headline?.tone === 'early' ? null : headline, reload };
}

/** Pay goes out at the end of the month, on the 1st, or another day. */
export const PAYDAY_CHOICES = ['monthEnd', 'first', 'other'] as const;
export type PaydayChoice = (typeof PAYDAY_CHOICES)[number];

const choiceOf = (payday: number | null): PaydayChoice =>
  payday === null || payday === PAYDAY_MONTH_END ? 'monthEnd' : payday === 1 ? 'first' : 'other';

export interface AheadForm {
  readonly open: boolean;
  readonly edit: () => void;
  readonly close: () => void;
  readonly payday: PaydayChoice;
  readonly setPayday: (choice: PaydayChoice) => void;
  /** The day typed for `other`. */
  readonly day: string;
  readonly setDay: (day: string) => void;
  readonly dayError: string | null;
  readonly safe: number | null;
  readonly setSafe: (safe: number | null) => void;
  /** The same, as typed in a plain field; past the most it takes, a keystroke is not typed. */
  readonly typeSafe: (text: string) => void;
  readonly safeMax: number;
  readonly busy: boolean;
  readonly error: string | null;
  /** What was saved, where the app shows no toast; else null. */
  readonly notice: string | null;
  readonly save: () => void;
}

/**
 * The day pay goes out and "Batas aman", saved on the server with the approval PIN on a shared device
 * (the app's own prompt), then counted again.
 */
export function useAheadForm(
  call: (settings: AheadSettings) => Promise<'saved' | 'offline' | 'denied' | 'unavailable'>,
  current: AheadSettings | null,
  reload: () => void,
): AheadForm {
  const [open, setOpen] = useState(false);
  const [payday, setPayday] = useState<PaydayChoice>('monthEnd');
  const [day, setDay] = useState('');
  const [safe, setSafe] = useState<number | null>(null);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const done = useDoneNote();
  const typed = Number(day);
  const badDay = payday === 'other' && !(day !== '' && typed >= 1 && typed < PAYDAY_MONTH_END);
  const edit = useCallback(() => {
    const set = current?.payday ?? null;
    setPayday(choiceOf(set));
    setDay(choiceOf(set) === 'other' ? String(set) : '');
    setSafe(current?.safe ?? null);
    setTried(false);
    setError(null);
    setOpen(true);
  }, [current]);
  const save = useCallback(() => {
    if (busy) return;
    setTried(true);
    if (badDay) return;
    setBusy(true);
    setError(null);
    void call({
      payday: payday === 'monthEnd' ? PAYDAY_MONTH_END : payday === 'first' ? 1 : typed,
      safe: safe === 0 ? null : safe,
    })
      .then((outcome) => {
        if (outcome === 'saved') {
          setOpen(false);
          done.say(t('auth.ahead.settings.saved'));
          reload();
          return;
        }
        setError(
          t(outcome === 'offline' ? 'auth.ahead.settings.offline' : 'auth.ahead.settings.failed'),
        );
      })
      .catch((failure: unknown) => {
        // The approval PIN asked and turned down: they chose not to, so nothing to say.
        if (!needsApprovalPin(failure)) setError(t('auth.ahead.settings.failed'));
      })
      .finally(() => setBusy(false));
  }, [badDay, busy, call, done, payday, reload, safe, typed]);
  return {
    open,
    edit,
    close: () => setOpen(false),
    payday,
    setPayday,
    day,
    setDay: (value) => setDay(value.replace(/\D/g, '').slice(0, 2)),
    dayError:
      tried && badDay
        ? t(
            typed === PAYDAY_MONTH_END
              ? 'auth.ahead.settings.dayLast'
              : 'auth.ahead.settings.dayBad',
          )
        : null,
    safe,
    setSafe,
    typeSafe: (text) => {
      if (acceptsRupiahText(text, AHEAD_SAFE_MAX)) setSafe(parseRupiah(text, AHEAD_SAFE_MAX));
    },
    safeMax: AHEAD_SAFE_MAX,
    busy,
    error,
    notice: done.note,
    save,
  };
}
