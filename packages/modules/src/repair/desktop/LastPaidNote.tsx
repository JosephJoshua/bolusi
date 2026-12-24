// What the customer paid the last time for the same repair, above the price being typed.
import type { LastPaidFact } from '../last-paid.js';

export function LastPaidNote({
  fact,
  testId,
}: {
  readonly fact: LastPaidFact;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <div
      className="flex items-center justify-between gap-4 rounded-md bg-surface-alt px-4 py-3"
      data-testid={testId}
    >
      <div>
        <p className="text-body text-text">{fact.title}</p>
        <p className="text-small text-text-muted">{fact.source}</p>
      </div>
      <p className="tabular shrink-0 text-body font-bold text-text">{fact.amount}</p>
    </div>
  );
}
