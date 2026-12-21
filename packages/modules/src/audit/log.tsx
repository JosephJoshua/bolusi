// Reading "Riwayat perubahan": the first page for the filters chosen, more on request, and what to
// say when it cannot be read. One hook for the phone, the PC and the web.
import { StaffAdminError } from '@bolusi/core';
import type { AuditEntry, AuditPage } from '@bolusi/schemas';
import { useCallback, useEffect, useRef, useState } from 'react';

import { auditQuery, type AuditFilters, type AuditReader } from './filters.js';

export type AuditProblem = 'offline' | 'denied' | 'failed';

export interface AuditLog {
  /** Null while the first page is read. */
  readonly entries: readonly AuditEntry[] | null;
  readonly stores: AuditPage['stores'];
  readonly people: AuditPage['people'];
  /** Another page waits. */
  readonly more: boolean;
  /** Reading the next page. */
  readonly loadingMore: boolean;
  readonly problem: AuditProblem | null;
  readonly loadMore: () => void;
  readonly retry: () => void;
  /** Every page there is for these filters, for "Unduh Excel" (at most `cap` lines). */
  readonly readAll: (cap: number) => Promise<readonly AuditEntry[]>;
}

function problemOf(error: unknown): AuditProblem {
  if (error instanceof StaffAdminError) {
    if (error.reason === 'offline') return 'offline';
    if (error.reason === 'denied') return 'denied';
  }
  return 'failed';
}

/** The log for `filters` (and one record, when `entityId` is set), newest first. */
export function useAuditLog(
  read: AuditReader,
  filters: AuditFilters,
  entityId: string | null = null,
): AuditLog {
  const [entries, setEntries] = useState<readonly AuditEntry[] | null>(null);
  const [scope, setScope] = useState<Pick<AuditPage, 'stores' | 'people'>>({
    stores: [],
    people: [],
  });
  const [next, setNext] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [problem, setProblem] = useState<AuditProblem | null>(null);
  const [attempt, setAttempt] = useState(0);
  const key = JSON.stringify([filters, entityId]);
  // Answers to an earlier choice of filters never land on a later one.
  const current = useRef(key);
  current.current = key;

  useEffect(() => {
    let live = true;
    setEntries(null);
    setNext(null);
    setProblem(null);
    read(auditQuery(filters, entityId)).then(
      (page) => {
        if (!live) return;
        setEntries(page.entries);
        setScope({ stores: page.stores, people: page.people });
        setNext(page.next);
      },
      (error: unknown) => {
        if (live) setProblem(problemOf(error));
      },
    );
    return () => {
      live = false;
    };
    // `key` stands for the filters and the record.
  }, [read, key, attempt]);

  const loadMore = useCallback(() => {
    if (next === null || loadingMore) return;
    const asked = key;
    setLoadingMore(true);
    read(auditQuery(filters, entityId, next)).then(
      (page) => {
        if (current.current !== asked) return;
        setEntries((shown) => [...(shown ?? []), ...page.entries]);
        setNext(page.next);
        setLoadingMore(false);
      },
      (error: unknown) => {
        if (current.current !== asked) return;
        setLoadingMore(false);
        setProblem(problemOf(error));
      },
    );
  }, [read, filters, entityId, next, loadingMore, key]);

  const readAll = useCallback(
    async (cap: number): Promise<readonly AuditEntry[]> => {
      const all: AuditEntry[] = [];
      let before: string | undefined;
      do {
        const page = await read({ ...auditQuery(filters, entityId, before), limit: 100 });
        all.push(...page.entries);
        before = page.next ?? undefined;
      } while (before !== undefined && all.length < cap);
      return all.slice(0, cap);
    },
    [read, filters, entityId],
  );

  return {
    entries,
    stores: scope.stores,
    people: scope.people,
    more: next !== null,
    loadingMore,
    problem,
    loadMore,
    retry: () => setAttempt((n) => n + 1),
    readAll,
  };
}
