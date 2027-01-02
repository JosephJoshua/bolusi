import { Ban, ChevronRight } from 'lucide-react';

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
  /** Opens the record behind the event (the servisan or sale it came from). */
  readonly onPress?: (() => void) | undefined;
  /** What pressing it does, in words where the chevron stands ("Kembalikan"). */
  readonly action?: string | undefined;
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
          {entry.onPress === undefined ? (
            <div className="min-w-0">
              <EntryText entry={entry} />
            </div>
          ) : (
            <button
              type="button"
              onClick={entry.onPress}
              data-testid={testId === undefined ? undefined : `${testId}.entry.${entry.key}.open`}
              className="-mx-2 -my-1 flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-left hover:bg-surface-alt focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
            >
              <span className="min-w-0 flex-1">
                <EntryText entry={entry} />
              </span>
              {entry.action === undefined ? (
                <ChevronRight aria-hidden className="size-4 shrink-0 text-text-muted" />
              ) : (
                <span className="shrink-0 text-body font-semibold text-primary">
                  {entry.action}
                </span>
              )}
            </button>
          )}
        </li>
      ))}
    </ol>
  );
}

function EntryText({ entry }: { readonly entry: TimelineEntry }): React.JSX.Element {
  return (
    <>
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-body font-semibold text-text">
        {entry.title}
        {entry.badge === undefined ? null : <Chip label={entry.badge} icon={Ban} tone="neutral" />}
      </span>
      <span className="block text-small text-text-muted">{entry.meta}</span>
      {entry.detail === undefined ? null : (
        <span className="mt-1 block whitespace-pre-line break-words text-body text-text">
          {entry.detail}
        </span>
      )}
    </>
  );
}
