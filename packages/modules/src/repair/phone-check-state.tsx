// The check of the phones in the store, shared by the phone screen and the PC page: every phone
// still here in shelf order, the ticks so far, the phones found without a slip, and saving them as
// one check.
import type { MediaRef } from '@bolusi/schemas';
import { useCallback, useMemo, useState } from 'react';

import { useActionRunner, useCapture, type ActionRunner } from '../screen-kit/index.js';
import type { QueryState } from '../screen-kit/live.js';
import { MAX_UNLISTED_PHONES } from './constants.js';
import { boardFilter, boardSort } from './flows.js';
import { tn } from './i18n.js';
import { CHECK_MAX, CHECK_PAGE, checkMatches, checkResult } from './phone-check.js';
import type { TicketSummaryRow } from './queries.js';
import { useRepairQuery, useRepairRuntime, type RepairRuntime } from './runtime.js';

/** Every phone still in the store, by servisan number, up to what one check may name. */
export async function readPhonesInStore(rt: RepairRuntime): Promise<readonly TicketSummaryRow[]> {
  const rows: TicketSummaryRow[] = [];
  let cursor: string | null = null;
  do {
    const page: { readonly rows: readonly TicketSummaryRow[]; readonly nextCursor: string | null } =
      await rt.query('listTickets', {
        filter: boardFilter('inStore', rt.userId, 0),
        sort: boardSort('inStore'),
        limit: CHECK_PAGE,
        ...(cursor === null ? {} : { cursor }),
      });
    rows.push(...page.rows);
    cursor = page.nextCursor;
  } while (cursor !== null && rows.length < CHECK_MAX);
  return rows.slice(0, CHECK_MAX);
}

/** A phone on the shelf that no servisan names: a photo of it, or what it is, or both. */
export interface UnlistedPhone {
  readonly what: string | null;
  readonly photo: MediaRef | null;
}

/** What a phone without a slip is called in the list, when only its photo says. */
export function unlistedName(phone: UnlistedPhone, index: number): string {
  return phone.what ?? tn('repair.check.unlistedNumber', { n: index + 1 });
}

/** One phone without a slip being noted: its photo, and what it is. */
export function useUnlistedForm(onAdd: (phone: UnlistedPhone) => void) {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  const media = useCapture(runner);
  const [photo, setPhoto] = useState<MediaRef | null>(null);
  const [what, setWhat] = useState('');
  const said = what.trim();
  return {
    runner,
    photo,
    what,
    setWhat,
    dirty: photo !== null || said !== '',
    /** What it still needs, under its button; null once it can be added. */
    missing: photo === null && said === '' ? tn('repair.check.unlistedMissing') : null,
    take: (): void => {
      void media
        .capture(() => runtime.capturePhoto({ title: tn('repair.check.unlisted') }))
        .then((captured) => {
          if (captured !== undefined && captured !== null) setPhoto(captured.mediaRef);
        });
    },
    add: (): void => {
      if (photo !== null || said !== '') onAdd({ photo, what: said === '' ? null : said });
    },
  };
}

/** A saved check: phones not found, and phones found without a slip. */
export interface PhoneCheckDone {
  readonly missing: number;
  readonly unlisted: number;
}

/** What a saved check came to, a sentence each. */
export function checkDoneText({ missing, unlisted }: PhoneCheckDone, total: number): string {
  return [
    ...(total === 0
      ? []
      : [
          missing === 0
            ? tn('repair.check.allFound')
            : tn('repair.check.savedMissing', { count: missing }),
        ]),
    ...(unlisted === 0 ? [] : [tn('repair.check.savedUnlisted', { count: unlisted })]),
  ].join(' ');
}

export interface PhoneCheck {
  readonly phones: QueryState<readonly TicketSummaryRow[]>;
  readonly ticked: ReadonlySet<string>;
  readonly toggle: (ticketId: string) => void;
  /** The listed phones a typed number or name keeps. */
  readonly shown: (text: string) => readonly TicketSummaryRow[];
  /** Listed phones still unticked, which saving records as not found. */
  readonly missing: number;
  readonly total: number;
  /** Phones found without a slip, in the order noted. */
  readonly unlisted: readonly UnlistedPhone[];
  /** Whether one more fits this check. */
  readonly mayAddUnlisted: boolean;
  readonly addUnlisted: (phone: UnlistedPhone) => void;
  readonly removeUnlisted: (phone: UnlistedPhone) => void;
  /** Something was ticked or noted, which leaving would lose. */
  readonly dirty: boolean;
  readonly runner: ActionRunner;
  /** Records the check; resolves with what it found, or undefined when refused. */
  readonly save: () => Promise<PhoneCheckDone | undefined>;
}

export function usePhoneCheck(reloadKey = 0): PhoneCheck {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  const phones = useRepairQuery(readPhonesInStore, `phoneCheck:${String(reloadKey)}`);
  const [unlisted, setUnlisted] = useState<readonly UnlistedPhone[]>([]);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set());
  const toggle = useCallback((ticketId: string) => {
    setTicked((current) => {
      const next = new Set(current);
      if (next.has(ticketId)) next.delete(ticketId);
      else next.add(ticketId);
      return next;
    });
  }, []);
  const listed = phones.status === 'ready' ? phones.data : null;
  // A phone that went home on another device meanwhile leaves the list, and its tick with it.
  const result = useMemo(() => checkResult(listed ?? [], ticked), [listed, ticked]);
  const shown = useCallback(
    (text: string) => (listed ?? []).filter((row) => checkMatches(row, text)),
    [listed],
  );
  const save = useCallback(
    () =>
      runner
        .run(() =>
          runtime.run('checkPhones', {
            found: [...result.found],
            missing: [...result.missing],
            shelf: true,
            unlisted: unlisted.map((phone) => ({ ...phone })),
          }),
        )
        .then((done) =>
          done === undefined
            ? undefined
            : { missing: result.missing.length, unlisted: unlisted.length },
        ),
    [runner, runtime, result, unlisted],
  );
  return {
    phones,
    ticked,
    toggle,
    shown,
    missing: result.missing.length,
    total: listed?.length ?? 0,
    unlisted,
    mayAddUnlisted: unlisted.length < MAX_UNLISTED_PHONES,
    addUnlisted: (phone) => setUnlisted((noted) => [...noted, phone]),
    removeUnlisted: (phone) => setUnlisted((noted) => noted.filter((one) => one !== phone)),
    dirty: ticked.size > 0 || unlisted.length > 0,
    runner,
    save,
  };
}
