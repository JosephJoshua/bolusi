// A name or number that stands for a record: clicked, it opens the record in the place that keeps it.
import { ChevronRight } from 'lucide-react';

import { useRecordPress, type NamedRecordRef } from '../record-links.js';

/**
 * `name` as a link to `record`; plain text where nothing here opens it. `heading` keeps a page's
 * title in its own colour, with a chevron to say it opens, so it never outshines the main action.
 */
export function RecordName({
  record,
  name,
  heading = false,
  testId,
}: {
  readonly record: NamedRecordRef | null;
  readonly name: string;
  readonly heading?: boolean | undefined;
  readonly testId?: string | undefined;
}): React.JSX.Element {
  const press = useRecordPress()(record);
  if (press === undefined) return <span data-testid={testId}>{name}</span>;
  return (
    <button
      type="button"
      onClick={press}
      className={`-my-0.5 cursor-pointer py-0.5 text-left underline-offset-2 hover:underline focus-visible:underline focus-visible:outline-none ${heading ? 'text-text' : 'text-primary'}`}
      data-testid={testId}
    >
      {name}
      {heading ? (
        <ChevronRight size={18} aria-hidden className="ml-0.5 inline-block text-text-muted" />
      ) : null}
    </button>
  );
}
