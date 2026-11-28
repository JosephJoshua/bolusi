// The check of the phones in the store, shared by the phone screen and the PC page: every phone
// still here in shelf order, the ticks so far, and saving them as one check.
import { useCallback, useMemo, useState } from 'react';

import { useActionRunner, type ActionRunner } from '../screen-kit/index.js';
import type { QueryState } from '../screen-kit/live.js';
import { boardFilter, boardSort } from './flows.js';
import { CHECK_MAX, CHECK_PAGE, checkMatches, checkResult } from './phone-check.js';
import type { PhoneCheckRow, TicketSummaryRow } from './queries.js';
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

/** The store's latest check; null before the first. */
export function useLastPhoneCheck(reloadKey = 0): QueryState<PhoneCheckRow | null> {
  return useRepairQuery(
    async (rt) => (await rt.query('lastPhoneCheck', {})).rows[0] ?? null,
    `lastPhoneCheck:${String(reloadKey)}`,
  );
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
  readonly runner: ActionRunner;
  /** Records the check; resolves with how many were not found, or undefined when refused. */
  readonly save: () => Promise<{ readonly missing: number } | undefined>;
}

export function usePhoneCheck(reloadKey = 0): PhoneCheck {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  const phones = useRepairQuery(readPhonesInStore, `phoneCheck:${String(reloadKey)}`);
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
          }),
        )
        .then((done) => (done === undefined ? undefined : { missing: result.missing.length })),
    [runner, runtime, result],
  );
  return {
    phones,
    ticked,
    toggle,
    shown,
    missing: result.missing.length,
    total: listed?.length ?? 0,
    runner,
    save,
  };
}
