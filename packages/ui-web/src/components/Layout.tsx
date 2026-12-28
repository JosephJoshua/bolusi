// Small layout pieces for detail panes and forms: a titled section, label/value facts, a card.
// A section's title sits close over its content (8) and far from the next section (the pane's 32).
// A line that explains the whole section is its `note`, right under the title, so the two read as one.
import { clsx } from 'clsx';
import type { ReactNode } from 'react';

import { FreshGlow } from './FreshGlow.js';

export function Section({
  title,
  note,
  action,
  children,
  className,
  testId,
}: {
  readonly title: string;
  /** One muted sentence about the whole section, right under its title. */
  readonly note?: ReactNode;
  readonly action?: ReactNode;
  readonly children: ReactNode;
  readonly className?: string | undefined;
  readonly testId?: string | undefined;
}): React.JSX.Element {
  return (
    <section data-testid={testId} className={clsx('flex flex-col gap-2', className)}>
      <div>
        <div className="flex min-h-8 flex-wrap items-center justify-between gap-x-3">
          <h3 className="text-heading font-semibold text-text">{title}</h3>
          {action === undefined || action === null ? null : (
            <div className="ml-auto flex items-center text-button-end">{action}</div>
          )}
        </div>
        {note === undefined || note === null ? null : (
          <p className="pb-1 text-small text-text-muted">{note}</p>
        )}
      </div>
      {children}
    </section>
  );
}

export function FactGrid({ children }: { readonly children: ReactNode }): React.JSX.Element {
  return (
    <dl className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-x-6 gap-y-4">
      {children}
    </dl>
  );
}

/**
 * A label over its value, with the one action that changes it. A `wide` fact takes the whole row
 * (a list one per line), and its action sits at the end of the label's line, so it stays put
 * however many lines the value takes.
 */
export function Fact({
  label,
  value,
  action,
  wide = false,
  testId,
}: {
  readonly label: string;
  readonly value: ReactNode;
  readonly action?: ReactNode;
  readonly wide?: boolean | undefined;
  readonly testId?: string | undefined;
}): React.JSX.Element {
  if (wide) {
    return (
      <div data-testid={testId} className="col-span-full min-w-0">
        <dt className="flex items-center justify-between gap-2 text-small text-text-muted">
          <span>{label}</span>
          {action === undefined || action === null ? null : (
            // Its height hangs over the lines around it, so the value stays right under its label.
            <span className="-my-1.5 text-button-end">{action}</span>
          )}
        </dt>
        <dd className="break-words text-body font-semibold text-text">{value}</dd>
      </div>
    );
  }
  return (
    <div data-testid={testId} className="min-w-0">
      <dt className="text-small text-text-muted">{label}</dt>
      <dd className="flex items-center gap-1 text-body font-semibold text-text">
        <span className="min-w-0 break-words">{value}</span>
        {action}
      </dd>
    </div>
  );
}

export function Card({
  children,
  className,
  freshId,
  testId,
}: {
  readonly children: ReactNode;
  readonly className?: string | undefined;
  /** The record the card shows: it glows once when another device changes it (`FreshGlow`). */
  readonly freshId?: string | undefined;
  readonly testId?: string | undefined;
}): React.JSX.Element {
  return (
    <div
      data-testid={testId}
      className={clsx(
        'rounded-md border border-border bg-surface p-4',
        // Its own layer, so the glow sits over the card's fill and under its content.
        freshId !== undefined && 'relative isolate',
        className,
      )}
    >
      {freshId === undefined ? null : <FreshGlow id={freshId} className="rounded-md" />}
      {children}
    </div>
  );
}
