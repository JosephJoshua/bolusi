// The shared faces of two things every list shows: a record's number and how far a record has got.
import { clsx } from 'clsx';

/**
 * A record's number (K7P-0199, TR-K7Q-0001, PO-W4M-0003, SO-PC1-0001), in the same face on every
 * screen: semibold, never broken across lines. No tabular figures: with them the UI font gives each
 * hyphen a figure-wide slot, so "TR-M2X-0018" reads "TR - M2X - 0018".
 */
export function RecordNumber({
  value,
  muted = false,
  size = 'body',
  testId,
}: {
  readonly value: string;
  /** A struck or cancelled record, or a number that is not the row's lead. */
  readonly muted?: boolean | undefined;
  /** `title` when the number is the heading of what is open (an opname). */
  readonly size?: 'body' | 'title' | undefined;
  readonly testId?: string | undefined;
}): React.JSX.Element {
  return (
    <span
      data-testid={testId}
      className={clsx(
        'whitespace-nowrap font-semibold',
        size === 'title' ? 'text-title' : 'text-body',
        muted ? 'text-text-muted' : 'text-text',
      )}
    >
      {value}
    </span>
  );
}

/**
 * How many of a record's things are done ("4/9" with a short bar): parts arrived, items received,
 * parts counted. `unit` names what is counted ("4/9 diterima"); `label` reads the whole of it
 * out ("4 dari 9 diterima").
 */
export function Progress({
  done,
  total,
  unit,
  label,
  testId,
}: {
  readonly done: number;
  readonly total: number;
  /** Already-localized, what is counted ("diterima"), written after the figure. */
  readonly unit: string;
  /** Already-localized, the whole progress as one sentence, for screen readers and the tooltip. */
  readonly label: string;
  readonly testId?: string | undefined;
}): React.JSX.Element {
  const share = total <= 0 ? 0 : Math.min(1, Math.max(0, done / total));
  const complete = total > 0 && done >= total;
  return (
    <span
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={done}
      title={label}
      data-testid={testId}
      className="inline-flex items-center gap-2"
    >
      <span className="tabular whitespace-nowrap text-body text-text">
        {done}/{total} <span className="text-text-muted">{unit}</span>
      </span>
      <span className="h-1.5 w-12 shrink-0 overflow-hidden rounded-full bg-border">
        <span
          className={clsx('block h-full rounded-full', complete ? 'bg-success' : 'bg-primary')}
          style={{ width: `${String(Math.round(share * 100))}%` }}
        />
      </span>
    </span>
  );
}
