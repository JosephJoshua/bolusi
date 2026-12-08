import { Ban } from 'lucide-react';

import { Chip } from './Chip.js';

export interface TimelineEntry {
  readonly key: string;
  readonly title: string;
  readonly meta: string;
  readonly detail?: string | undefined;
  /** What became of the event since, as a chip after its title ("Dibatalkan"). */
  readonly badge?: string | undefined;
  /** `danger`: an event that undid an earlier one (a receipt voided), its dot in red. */
  readonly tone?: 'danger' | undefined;
}

/** What happened, newest first, as a line of dots. */
export function Timeline({
  entries,
  testId,
}: {
  readonly entries: readonly TimelineEntry[];
  readonly testId?: string | undefined;
}): React.JSX.Element {
  return (
    <ol data-testid={testId} className="flex flex-col">
      {entries.map((entry, index) => (
        <li key={entry.key} className="relative flex gap-3 pb-4 last:pb-0">
          {index === entries.length - 1 ? null : (
            <span aria-hidden className="absolute left-[5px] top-4 h-full w-px bg-border" />
          )}
          <span
            aria-hidden
            className={
              index === 0
                ? entry.tone === 'danger'
                  ? 'relative mt-1.5 size-[11px] shrink-0 rounded-full bg-danger'
                  : 'relative mt-1.5 size-[11px] shrink-0 rounded-full bg-primary'
                : entry.tone === 'danger'
                  ? 'relative mt-1.5 size-[11px] shrink-0 rounded-full border-2 border-danger bg-surface'
                  : 'relative mt-1.5 size-[11px] shrink-0 rounded-full border-2 border-border bg-surface'
            }
          />
          <div className="min-w-0">
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-body font-semibold text-text">
              {entry.title}
              {entry.badge === undefined ? null : (
                <Chip label={entry.badge} icon={Ban} tone="neutral" />
              )}
            </p>
            <p className="text-small text-text-muted">{entry.meta}</p>
            {entry.detail === undefined ? null : (
              <p className="mt-1 whitespace-pre-line break-words text-body text-text">
                {entry.detail}
              </p>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}
