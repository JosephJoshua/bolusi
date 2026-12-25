// "Ditunggu pelanggan" on an item's page: who waits for it (waited-item.tsx).
import { Section } from '@bolusi/ui-web';

import { RecordName } from '../../screen-kit/desktop/record-name.js';
import { ti } from '../i18n.js';
import { useWaitedItem } from '../waited-item.js';

const testId = 'inventory.desk.part.waited';

export function WaitedItemSection({
  itemId,
}: {
  readonly itemId: string;
}): React.JSX.Element | null {
  const waited = useWaitedItem(itemId);
  if (waited === null) return null;
  return (
    <Section title={ti('inventory.waited.title')} testId={testId}>
      <ul>
        {waited.lines.map((line, index) => (
          <li
            key={line.key}
            className={`flex items-center gap-4 py-2 text-body text-text ${index === 0 ? '' : 'border-t border-border'}`}
          >
            <span className="min-w-0 flex-1">{line.label}</span>
            <span className="font-semibold">
              <RecordName record={line.record} name={line.value} testId={`${testId}.${line.key}`} />
            </span>
          </li>
        ))}
      </ul>
      {waited.onTheWay === null ? null : (
        <p className="pt-1 text-small text-text-muted">{waited.onTheWay}</p>
      )}
    </Section>
  );
}
