// Noting how a Kiriman travels on the PC, as the phone's TrackingStep: in how many days it should
// arrive, the carrier, the resi and the boxes. Everything is optional.
import { Segmented, TextField } from '@bolusi/ui-web';

import { TaskDialog } from '../../screen-kit/desktop/index.js';
import { ti } from '../i18n.js';
import type { TransferDetailRow } from '../transfers/queries.js';
import { ARRIVAL_PICKS, useTrackingForm, type ArrivalPick } from '../transfers/tracking-forms.js';

const PICKS: readonly ArrivalPick[] = ['none', ...ARRIVAL_PICKS, 'other'];

function pickLabel(pick: ArrivalPick): string {
  return pick === 'none'
    ? ti('inventory.tracking.none')
    : pick === 'other'
      ? ti('inventory.tracking.other')
      : ti('inventory.tracking.inDays', { count: pick });
}

export function TrackingDialog({
  transfer,
  onClose,
  onDone,
}: {
  readonly transfer: TransferDetailRow;
  readonly onClose: () => void;
  readonly onDone: () => void;
}): React.JSX.Element {
  const form = useTrackingForm(transfer, onDone);
  const testId = 'inventory.desk.tracking';
  return (
    <TaskDialog
      title={ti('inventory.tracking.title')}
      description={transfer.transferNumber}
      runner={form.runner}
      dirty={form.dirty}
      discard={{
        title: ti('inventory.discard.title'),
        message: ti('inventory.discard.message'),
        confirm: ti('inventory.discard.confirm'),
        keep: ti('inventory.discard.keep'),
      }}
      onClose={onClose}
      submitLabel={ti('inventory.tracking.save')}
      onSubmit={form.save}
      submitDisabled={!form.dirty}
      size="md"
      testId={testId}
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <span className="text-small font-semibold text-text">
            {ti('inventory.tracking.arrival')}
          </span>
          <Segmented
            label={ti('inventory.tracking.arrival')}
            options={PICKS.map((pick) => ({ value: String(pick), label: pickLabel(pick) }))}
            value={String(form.pick)}
            onChange={(picked) =>
              form.setPick(PICKS.find((pick) => String(pick) === picked) ?? 'none')
            }
            testId={`${testId}.pick`}
          />
          {form.pick === 'other' ? (
            <TextField
              label={ti('inventory.tracking.daysField')}
              inputClassName="tabular text-right"
              className="w-48"
              value={form.days}
              onChange={(event) => form.setDays(event.target.value)}
              inputMode="numeric"
              error={form.daysError}
              data-testid={`${testId}.days`}
            />
          ) : null}
          {form.arrivalText === null ? null : (
            <span className="text-small text-text-muted" data-testid={`${testId}.by`}>
              {form.arrivalText}
            </span>
          )}
        </div>
        <TextField
          label={ti('inventory.tracking.carrier')}
          placeholder={ti('inventory.tracking.carrierPlaceholder')}
          value={form.carrier}
          onChange={(event) => form.setCarrier(event.target.value)}
          data-testid={`${testId}.carrier`}
        />
        <div className="grid grid-cols-[1fr_8rem] gap-4">
          <TextField
            label={ti('inventory.tracking.resi')}
            value={form.resi}
            onChange={(event) => form.setResi(event.target.value)}
            data-testid={`${testId}.resi`}
          />
          <TextField
            label={ti('inventory.tracking.boxes')}
            inputClassName="tabular text-right"
            value={form.boxes}
            onChange={(event) => form.setBoxes(event.target.value)}
            inputMode="numeric"
            data-testid={`${testId}.boxes`}
          />
        </div>
      </div>
    </TaskDialog>
  );
}
