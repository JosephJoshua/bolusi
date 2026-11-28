// On a servisan that holds parts in another Kualitas than its customer agreed to: what was taken,
// what was agreed, and "Tandai sudah dicek" for an owner or Manajer. Nothing shows otherwise.
import { Button, Section } from '@bolusi/ui-web';
import { TriangleAlert } from 'lucide-react';

import type { ActionRunner } from '../../screen-kit/index.js';
import { tn } from '../i18n.js';
import { useWrongGradeNotice } from '../part-grade-notice.js';
import type { TicketDetailRow } from '../queries.js';

export function WrongGradeSection({
  ticket,
  now,
  runner,
  onChecked,
  testId,
}: {
  readonly ticket: TicketDetailRow;
  readonly now: () => number;
  readonly runner: ActionRunner;
  readonly onChecked: (message: string) => void;
  readonly testId: string;
}): React.JSX.Element | null {
  const { notice, canMark, mark } = useWrongGradeNotice(ticket, now, { runner, onChecked });
  if (notice === null) return null;
  return (
    <Section
      title={notice.title}
      action={
        canMark ? (
          <Button
            label={tn('repair.partGrade.check')}
            variant="text"
            size="sm"
            onClick={mark}
            disabled={runner.busy}
            data-testid={`${testId}.check`}
          />
        ) : undefined
      }
      testId={testId}
    >
      <div className="flex items-start gap-2">
        <TriangleAlert size={16} aria-hidden className="mt-1 shrink-0 text-warning" />
        <div className="min-w-0">
          <p className="text-body text-text">{notice.taken}</p>
          <p className="text-small text-text-muted">{notice.agreed}</p>
        </div>
      </div>
    </Section>
  );
}
