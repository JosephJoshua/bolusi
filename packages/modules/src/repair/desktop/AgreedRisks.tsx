// What the customer agreed to before their phone is opened, on the PC: asked at the intake or later
// on the servisan.
import { ChipGrid, Segmented, TextField } from '@bolusi/ui-web';

import { risksForm } from '../agree-risks.js';
import { MAX_OTHER_RISK, type AgreedRisks } from '../agreed-risks.js';
import { tn } from '../i18n.js';

export function AgreedRisksFields({
  value,
  onChange,
  testId,
}: {
  readonly value: AgreedRisks;
  readonly onChange: (next: AgreedRisks) => void;
  readonly testId: string;
}): React.JSX.Element {
  const form = risksForm(value, onChange);
  return (
    <div className="flex flex-col gap-4">
      <div>
        <p className="mb-2 text-body text-text-muted">{tn('repair.risks.ask')}</p>
        <ChipGrid
          label={tn('repair.risks.title')}
          options={form.risks}
          isSelected={form.picked}
          onToggle={form.toggle}
        />
      </div>
      <TextField
        label={tn('repair.risks.other')}
        value={form.other}
        onChange={(event) => form.setOther(event.target.value)}
        maxLength={MAX_OTHER_RISK}
        data-testid={`${testId}.other`}
      />
      <div>
        <p className="mb-2 text-small font-semibold text-text">{tn('repair.risks.eraseAsk')}</p>
        <Segmented
          label={tn('repair.risks.eraseAsk')}
          options={form.dataOptions}
          value={form.data}
          onChange={form.setData}
          testId={`${testId}.data`}
        />
      </div>
    </div>
  );
}
