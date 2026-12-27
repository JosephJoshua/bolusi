// The demo shop's opening hours ("Jam buka toko"): open every day until someone sets them.
import { REPAIR_REFUSALS } from './rules.js';
import {
  currentHours,
  type StoreClosure,
  type StoreHoursRecord,
  type StoreWeekSet,
} from './store-hours.js';

type Input = Record<string, unknown>;

export function demoStoreHours({
  now,
  notify,
}: {
  readonly now: () => number;
  readonly notify: () => void;
}) {
  let weeks: readonly StoreWeekSet[] = [];
  let closures: readonly StoreClosure[] = [];
  const cancelled = new Set<string>();
  let removed: StoreHoursRecord['removed'] = [];
  const record = (): StoreHoursRecord => ({ weeks, closures, removed });
  return {
    record,
    hours: () => currentHours(record()),
    queries: {
      storeHours: () => Promise.resolve({ rows: [record()], nextCursor: null }),
    },
    commands: {
      setStoreHours: ({ week }: Input) => {
        weeks = [...weeks, { from: now(), week: week as StoreWeekSet['week'] }];
        notify();
        return { week };
      },
      addStoreClosure: (input: Input) => {
        const closureId = `closed-${String(closures.length + cancelled.size + 1)}`;
        const added = {
          ...(input as unknown as Omit<StoreClosure, 'id' | 'addedAt'>),
          id: closureId,
          addedAt: now(),
        };
        closures = [...closures, added].sort((a, b) => a.fromDay.localeCompare(b.fromDay));
        notify();
        return { closureId };
      },
      cancelStoreClosure: (input: Input) => {
        const closureId = String(input['closureId']);
        if (cancelled.has(closureId)) throw REPAIR_REFUSALS.refuse('closureCancelled');
        const standing = closures.find((closure) => closure.id === closureId);
        if (standing === undefined) {
          throw REPAIR_REFUSALS.refuse('closureNotFound', { code: 'ENTITY_NOT_FOUND' });
        }
        closures = closures.filter((closure) => closure.id !== closureId);
        const { fromDay, toDay, addedAt } = standing;
        removed = [...removed, { fromDay, toDay, addedAt, removedAt: now() }];
        cancelled.add(closureId);
        notify();
        return { closureId };
      },
    },
  };
}
