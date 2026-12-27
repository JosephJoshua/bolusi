// What can be done to the ticked rows, under the table while any are ticked: how many, the
// actions, and a way to clear the ticks.
import type { ReactNode } from 'react';

import { Button } from './Button.js';

export function BulkBar({
  count,
  countLabel,
  actions,
  clearLabel,
  onClear,
  testId,
}: {
  readonly count: number;
  /** Already in words ("3 dipilih"). */
  readonly countLabel: string;
  readonly actions: ReactNode;
  readonly clearLabel: string;
  readonly onClear: () => void;
  readonly testId?: string | undefined;
}): React.JSX.Element | null {
  if (count === 0) return null;
  return (
    <div
      role="toolbar"
      aria-label={countLabel}
      data-testid={testId}
      className="flex animate-rise-in flex-wrap items-center gap-3 border-t border-border bg-info-bg px-6 py-2"
    >
      <span className="text-body font-semibold text-text">{countLabel}</span>
      <div className="flex flex-wrap items-center gap-2">{actions}</div>
      {/* Its words, not its unseen box, end on the bar's edge, also on a line of their own. */}
      <Button
        label={clearLabel}
        variant="text"
        size="sm"
        className="-mr-2 ml-auto"
        onClick={onClear}
      />
    </div>
  );
}
