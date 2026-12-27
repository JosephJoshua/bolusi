/** A list's views: those always in view, and those that wait under "Lainnya". */
export interface SplitViews<T> {
  readonly shown: readonly T[];
  readonly more: readonly T[];
}

/**
 * Keeps a list's everyday views in sight and puts the rarely opened ones under "Lainnya", so someone
 * who reads slowly chooses among a few. A rare view comes forward while it is open, and while its
 * count says something waits there, so nothing that needs doing is ever hidden. One left alone is
 * shown: a button that opens one choice saves nobody a tap.
 */
export function splitViews<
  V extends string,
  T extends { readonly value: V; readonly count?: number | undefined },
>(views: readonly T[], rare: ReadonlySet<V>, open: V): SplitViews<T> {
  const waits = (view: T): boolean =>
    rare.has(view.value) && view.value !== open && (view.count ?? 0) === 0;
  const more = views.filter(waits);
  return more.length < 2
    ? { shown: views, more: [] }
    : { shown: views.filter((view) => !waits(view)), more };
}
