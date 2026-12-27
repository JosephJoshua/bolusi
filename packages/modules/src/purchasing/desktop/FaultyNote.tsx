/** A warning line, as "Sering rusak" under a part being ordered (PC); nothing when `note` is null. */
import { TriangleAlert } from 'lucide-react';

export function FaultyNote({
  note,
  testId,
}: {
  readonly note: string | null;
  readonly testId: string;
}): React.JSX.Element | null {
  if (note === null) return null;
  return (
    <p className="flex items-start gap-1 text-small text-warning" data-testid={testId}>
      <TriangleAlert size={14} aria-hidden className="mt-0.5 shrink-0" />
      <span>{note}</span>
    </p>
  );
}
