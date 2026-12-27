// "Kunci layar otomatis" on the PC, the phone's IdleLockScreen: how long every store's devices wait
// unused before they ask for a PIN again. A click saves it; the server decides, so it needs internet.
import { staffAdminFailure, type StaffAdminFailure } from '@bolusi/core';
import type { IdleLockControls } from '@bolusi/device/bootstrap/staff';
import {
  idleLockChoices,
  idleLockFailureText,
  idleLockSavedText,
} from '@bolusi/device/models/staff/idle-lock';
import { t } from '@bolusi/i18n';
import { useDoneNote, useOnChange } from '@bolusi/modules/screen-kit';
import { Banner, ChoiceList, SettingsPanel, Skeleton } from '@bolusi/ui-web';
import { useRef, useState } from 'react';

const TEST_ID = 'desktop.settings.idleLock';

export function IdleLockPanel({
  controls,
}: {
  readonly controls: IdleLockControls;
}): React.JSX.Element {
  const [current, setCurrent] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<StaffAdminFailure | null>(null);
  const { note: done, say } = useDoneNote();
  const latest = useRef(controls);
  latest.current = controls;

  useOnChange(() => {
    void latest.current
      .read()
      .then(setCurrent, (error: unknown) => setFailure(staffAdminFailure(error)));
  }, []);

  const choose = (seconds: number): void => {
    if (saving || seconds === current) return;
    setSaving(true);
    setFailure(null);
    say(null);
    controls
      .set(seconds)
      .then(
        () => {
          setCurrent(seconds);
          say(idleLockSavedText(seconds));
        },
        (error: unknown) => setFailure(staffAdminFailure(error)),
      )
      .finally(() => setSaving(false));
  };

  return (
    <SettingsPanel title={t('auth.idleLock.title')} lead={t('auth.idleLock.lead')} testId={TEST_ID}>
      {failure !== null ? (
        <Banner
          tone={failure === 'offline' ? 'warning' : 'danger'}
          message={idleLockFailureText(failure)}
        />
      ) : done === null ? null : (
        <Banner
          tone="success"
          message={done}
          onDismiss={() => say(null)}
          dismissLabel={t('core.action.close')}
        />
      )}
      <div className="flex max-w-md flex-col gap-3">
        {current === null ? (
          <Skeleton className="h-48" />
        ) : (
          <ChoiceList
            options={idleLockChoices(current).map((choice) => ({
              value: String(choice.seconds),
              label: choice.label,
              detail: choice.detail,
            }))}
            value={String(current)}
            onChange={(next) => choose(Number(next))}
            label={t('auth.idleLock.title')}
            testId={`${TEST_ID}.choices`}
          />
        )}
        <p className="text-small text-text-muted">{t('auth.idleLock.scope')}</p>
      </div>
    </SettingsPanel>
  );
}
