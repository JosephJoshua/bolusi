// "Kunci layar otomatis" (the main owner's, from Settings): how long every store's devices wait
// unused before they ask for a PIN again. A tap saves it; the server decides, so it needs internet.
import { staffAdminFailure, type StaffAdminFailure } from '@bolusi/core';
import type { IdleLockControls } from '@bolusi/device/bootstrap/staff';
import {
  idleLockChoices,
  idleLockFailureText,
  idleLockSavedText,
} from '@bolusi/device/models/staff/idle-lock';
import { t } from '@bolusi/i18n';
import { useDoneNote } from '@bolusi/modules/screen-kit';
import { Banner, ListRow, Rows, Text, color, space, type } from '@bolusi/ui';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { useLatestCallback } from '../../hooks/useLatestCallback.js';
import { StaffShell } from '../staff/StaffPages.js';

export function IdleLockScreen({
  controls,
  onClose,
}: {
  readonly controls: IdleLockControls;
  readonly onClose: () => void;
}): React.JSX.Element {
  const [current, setCurrent] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<StaffAdminFailure | null>(null);
  const { note: done, say } = useDoneNote();

  const read = useLatestCallback(controls.read);
  useEffect(() => {
    void read().then(setCurrent, (error: unknown) => setFailure(staffAdminFailure(error)));
  }, [read]);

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
    <StaffShell
      title={t('auth.idleLock.title')}
      onBack={onClose}
      scrollable
      banner={
        failure !== null ? (
          <Banner
            variant={failure === 'offline' ? 'warning' : 'danger'}
            message={idleLockFailureText(failure)}
            testID="idle-lock-failure"
          />
        ) : done === null ? undefined : (
          <Banner
            variant="info"
            message={done}
            onDismiss={() => say(null)}
            testID="idle-lock-done"
          />
        )
      }
    >
      <View style={styles.page}>
        <Text style={styles.lead}>{t('auth.idleLock.lead')}</Text>
        {current === null ? null : (
          <Rows style={styles.rows} accessibilityRole="radiogroup">
            {idleLockChoices(current).map((choice) => (
              <ListRow
                key={choice.seconds}
                primaryText={choice.label}
                secondaryText={choice.detail}
                selected={choice.seconds === current}
                onPress={() => choose(choice.seconds)}
                testID={`idle-lock-${String(choice.seconds)}`}
              />
            ))}
          </Rows>
        )}
        <Text style={styles.scope}>{t('auth.idleLock.scope')}</Text>
      </View>
    </StaffShell>
  );
}

const styles = StyleSheet.create({
  page: { paddingTop: space.md, gap: space.md },
  lead: { ...type.body, color: color.text },
  rows: { marginHorizontal: -space.lg },
  scope: { ...type.bodySm, color: color.textMuted },
});
