// "Pembulatan tunai" in Settings on the PC: the step this store rounds a sale paid all in cash to.
// The choice and the save live in `useCashRoundingSettings`; this only draws them.
import { t } from '@bolusi/i18n';
import { Banner, Button, ChoiceList, SettingsPanel } from '@bolusi/ui-web';
import { useEffect, useState } from 'react';

import { ActionError, QueryPanel } from '../../screen-kit/desktop/index.js';
import { useDoneNote } from '../../screen-kit/index.js';
import { CASH_ROUNDING_CHOICES, useCashRoundingSettings } from '../cash-rounding-settings.js';
import { tsales } from '../i18n.js';

export interface CashRoundingSettingsProps {
  /** Says whether a picked step is unsaved, so Settings asks before leaving it. */
  readonly onDirtyChange?: ((dirty: boolean) => void) | undefined;
}

export function CashRoundingSettings({
  onDirtyChange,
}: CashRoundingSettingsProps): React.JSX.Element {
  const [retry, setRetry] = useState(0);
  const settings = useCashRoundingSettings(retry);
  const { note, say } = useDoneNote();
  const testId = 'sales.desk.rounding';
  useEffect(() => {
    onDirtyChange?.(settings.dirty);
  }, [settings.dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);
  return (
    <SettingsPanel
      title={tsales('sales.rounding.title')}
      lead={tsales('sales.rounding.hint')}
      actions={
        <Button
          label={tsales('sales.rounding.save')}
          variant="primary"
          disabled={!settings.dirty}
          busy={settings.runner.busy}
          onClick={() => settings.save(say)}
          data-testid={`${testId}.save`}
        />
      }
      testId={testId}
    >
      {note === null ? null : (
        <Banner
          tone="success"
          message={note}
          onDismiss={() => say(null)}
          dismissLabel={t('core.action.close')}
        />
      )}
      <ActionError errorCode={settings.runner.errorCode} onDismiss={settings.runner.clearError} />
      <QueryPanel query={settings.query} onRetry={() => setRetry((n) => n + 1)}>
        {() => (
          <div className="max-w-sm">
            <ChoiceList
              label={tsales('sales.rounding.title')}
              options={CASH_ROUNDING_CHOICES.map((choice) => ({
                value: choice.value,
                label: choice.label(),
              }))}
              value={`${settings.step}`}
              onChange={settings.pick}
              testId={`${testId}.step`}
              testIdPerOption
            />
          </div>
        )}
      </QueryPanel>
    </SettingsPanel>
  );
}
