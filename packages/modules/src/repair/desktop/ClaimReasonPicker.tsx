// "Mengapa HP ini kembali?": the four answers of a warranty claim, each with what it means, and under
// a failed part, which of the recorded parts it was (the phone's ClaimReasonPicker).
import { ChoiceList, IconChoice } from '@bolusi/ui-web';
import { PackageX, SearchCheck, UserX, Wrench, type LucideIcon } from 'lucide-react';

import type { ClaimReasonPick } from '../claim-reason-pick.js';
import { CLAIM_REASONS, type ClaimReasonKind } from '../claim-reason.js';
import { tn } from '../i18n.js';

const ICON: Readonly<Record<ClaimReasonKind, LucideIcon>> = {
  part: PackageX,
  work: Wrench,
  damage: UserX,
  none: SearchCheck,
};

export function ClaimReasonPicker({
  pick,
  testId,
}: {
  readonly pick: ClaimReasonPick;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <div className="flex flex-col gap-4">
      <IconChoice
        label={tn('repair.claimReason.question')}
        options={CLAIM_REASONS.map((reason) => ({
          value: reason,
          icon: ICON[reason],
          label: tn(`repair.claimReason.${reason}`),
          hint: tn(`repair.claimReason.${reason}Hint`),
        }))}
        value={pick.reason}
        onChange={pick.setReason}
        testId={testId}
      />
      {pick.parts.length === 0 ? null : (
        <div>
          <p className="mb-1.5 text-small font-medium text-text-muted">
            {tn('repair.claimReason.whichPart')}
          </p>
          <ChoiceList
            label={tn('repair.claimReason.whichPart')}
            options={pick.parts}
            value={pick.part}
            onChange={pick.setPart}
            testId={`${testId}.parts`}
            testIdPerOption
          />
        </div>
      )}
      {pick.rusakHint === null ? null : (
        <p className="text-small text-warning" data-testid={`${testId}.rusakFirst`}>
          {pick.rusakHint}
        </p>
      )}
    </div>
  );
}
