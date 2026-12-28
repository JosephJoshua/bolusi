// A figure split by store, technician, part or category on the PC, largest first: each row its name
// and amount with a bar under it against the largest. A row that opens lights up under the mouse and
// is a button; the folded tail ("12 sparepart lain") is quieter and never opens. The phone's
// RankChart (`@bolusi/ui`) draws the same rows.
import type { RankRow } from '@bolusi/ui/chart';
import { chart } from '@bolusi/ui/tokens';
import { clsx } from 'clsx';

export function RankChart({
  rows,
  onSelect,
  testId = 'rank-chart',
}: {
  readonly rows: readonly RankRow[];
  /** Opens a row (that store's payments). Without it the rows only read. */
  readonly onSelect?: ((key: string) => void) | undefined;
  readonly testId?: string;
}): React.JSX.Element {
  const largest = Math.max(0, ...rows.filter((row) => row.rest !== true).map((row) => row.value));
  return (
    <ul className="flex flex-col divide-y divide-border" data-testid={testId}>
      {rows.map((row) => {
        const share = largest <= 0 || row.rest === true ? 0 : Math.max(0, row.value) / largest;
        const opens = onSelect !== undefined && row.rest !== true;
        const body = (
          <>
            <span className="flex items-start gap-3">
              <span className={clsx('flex-1', row.rest === true && 'text-text-muted')}>
                {row.label}
              </span>
              <span
                className={clsx(
                  'whitespace-nowrap tabular-nums',
                  row.rest === true ? 'text-text-muted' : 'font-semibold',
                  opens &&
                    'underline decoration-border underline-offset-4 group-hover:text-primary group-hover:decoration-primary',
                )}
              >
                {row.valueText}
              </span>
            </span>
            {row.detail == null ? null : (
              <span className="text-small text-text-muted">{row.detail}</span>
            )}
            {share === 0 ? null : (
              <span className="mb-1 block">
                <span
                  className="block rounded-full"
                  style={{
                    width: `${String(share * 100)}%`,
                    minWidth: chart.bar,
                    height: chart.bar,
                    backgroundColor: chart.barFill,
                  }}
                />
              </span>
            )}
          </>
        );
        return (
          <li key={row.key} data-testid={`${testId}-row-${row.key}`}>
            {opens ? (
              <button
                type="button"
                onClick={() => onSelect(row.key)}
                className="group -mx-2 flex w-[calc(100%+16px)] cursor-pointer flex-col gap-1 rounded-sm px-2 py-2 text-left hover:bg-surface-alt focus-visible:outline-2 focus-visible:outline-primary"
              >
                {body}
              </button>
            ) : (
              <div className="flex flex-col gap-1 py-2">{body}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
