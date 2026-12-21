// What "Riwayat perubahan" is narrowed to, and the server query it makes: shared by the phone,
// the PC and the web, apart from the hook that reads it.
import type { AuditPage, AuditQuery } from '@bolusi/schemas';

import { dayRangeBounds, type DayRange } from '../screen-kit/days.js';
import { kindsOf, type AuditShow } from './lines.js';

/** Reads one page of the log, live from the server, as the signed-in owner. */
export type AuditReader = (query: AuditQuery) => Promise<AuditPage>;

/** What the owner narrowed the log to; every list empty means all. */
export interface AuditFilters {
  readonly shows: readonly AuditShow[];
  readonly storeIds: readonly string[];
  readonly userIds: readonly string[];
  readonly areas: readonly string[];
  /** The store days it was made on; null for any time. */
  readonly days: DayRange | null;
}

export const NO_AUDIT_FILTERS: AuditFilters = {
  shows: [],
  storeIds: [],
  userIds: [],
  areas: [],
  days: null,
};

/** How many filters are on, for the filter button's badge. */
export function auditFilterCount(filters: AuditFilters): number {
  return (
    filters.shows.length +
    filters.storeIds.length +
    filters.userIds.length +
    filters.areas.length +
    (filters.days === null ? 0 : 1)
  );
}

export function auditQuery(
  filters: AuditFilters,
  entityId: string | null,
  before?: string,
): AuditQuery {
  const list = <T>(values: readonly T[]) => (values.length === 0 ? undefined : values);
  const days = filters.days === null ? null : dayRangeBounds(filters.days);
  return {
    kinds: kindsOf(filters.shows),
    storeIds: list(filters.storeIds),
    userIds: list(filters.userIds),
    areas: list(filters.areas),
    entityId: entityId ?? undefined,
    from: days?.from,
    to: days?.before,
    before,
  };
}
