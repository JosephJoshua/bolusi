// The phones other stores of the business sent here to repair, over the board until someone takes
// each one in: the store, the phone, what is wrong, and "Terima HP", which starts its intake.
import { Button } from '@bolusi/ui-web';

import type { IntakeDraft } from '../flows.js';
import { tn } from '../i18n.js';
import type { IncomingPhonesShown } from '../store-jobs-view.js';

export function IncomingPhones({
  onTake,
  incoming,
}: {
  readonly onTake: (draft: IntakeDraft) => void;
  readonly incoming: IncomingPhonesShown;
}): React.JSX.Element | null {
  const { phones, more } = incoming;
  const testId = 'repair.desk.board.incoming';
  if (phones.length === 0) return null;
  return (
    <section
      aria-label={tn('repair.storeJob.title')}
      className="flex flex-col gap-2 px-6 pt-3"
      data-testid={testId}
    >
      {phones.map((phone, index) => (
        <div
          key={phone.id}
          className="flex items-center gap-4 rounded-sm bg-info-bg px-4 py-2"
          data-testid={`${testId}.${String(index)}`}
        >
          <div className="min-w-0 flex-1">
            <p className="text-body text-text">
              <span className="font-semibold">{phone.device}</span> · {phone.from}
            </p>
            <p className="text-small text-text-muted">{phone.lines.join(' · ')}</p>
          </div>
          <Button
            label={tn('repair.storeJob.take')}
            size="sm"
            onClick={() => onTake(phone.intake)}
            data-testid={`${testId}.${String(index)}.take`}
          />
        </div>
      ))}
      {more === null ? null : (
        <div>
          <Button
            label={more.label}
            variant="text"
            size="sm"
            onClick={more.show}
            data-testid={`${testId}.all`}
          />
        </div>
      )}
    </section>
  );
}
