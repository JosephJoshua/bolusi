/**
 * TeamStaff — Tim's Karyawan section on the phone: the colleagues' pages, one row each. A screen of
 * its own, apart from Absensi's and Gaji's lists, so only this short page scrolls as a whole.
 */
import { t } from '@bolusi/i18n';
import { AppShell, ListRow, Rows, space } from '@bolusi/ui';
import type { ReactNode } from 'react';
import { StyleSheet } from 'react-native';

import { RowIcon } from '../settings/SettingsScreen.js';

/** The colleagues' pages under Karyawan; each is there only for someone who may use it. */
export interface StaffPages {
  readonly onOpenStaff?: (() => void) | undefined;
  readonly onOpenStaffPins?: (() => void) | undefined;
  readonly onOpenRoles?: (() => void) | undefined;
  readonly onOpenLimits?: (() => void) | undefined;
  /** Colleagues whose PIN is locked here, said on "PIN karyawan". */
  readonly lockedStaffCount: number;
}

export function TeamStaff({
  title,
  sections,
  staff,
  syncChip,
  onBack,
}: {
  readonly title: string;
  /** Tim's section switch, shown over the rows. */
  readonly sections: ReactNode;
  readonly staff: StaffPages;
  readonly syncChip: ReactNode;
  readonly onBack: () => void;
}): React.JSX.Element {
  return (
    <AppShell
      scrollable
      title={title}
      titleVariant="root"
      onBack={onBack}
      backLabel={t('core.action.back')}
      syncChip={syncChip}
      avatar={null}
      testID="team.staff"
    >
      {sections}
      <StaffRows {...staff} />
    </AppShell>
  );
}

function StaffRows({
  onOpenStaff,
  onOpenStaffPins,
  onOpenRoles,
  onOpenLimits,
  lockedStaffCount,
}: StaffPages): React.JSX.Element {
  return (
    <Rows style={styles.rows} inset>
      {onOpenStaff === undefined ? null : (
        <ListRow
          leading={<RowIcon name="staff" />}
          primaryText={t('auth.staff.title')}
          secondaryText={t('auth.staff.settingsSummary')}
          onPress={onOpenStaff}
          testID="team.staff.people"
        />
      )}
      {onOpenStaffPins === undefined ? null : (
        <ListRow
          leading={<RowIcon name="pin" />}
          primaryText={t('auth.pin.staff.title')}
          secondaryText={
            lockedStaffCount > 0
              ? t('core.settings.staffPinsLocked', { count: lockedStaffCount })
              : t('core.settings.staffPinsSummary')
          }
          onPress={onOpenStaffPins}
          testID="team.staff.pins"
        />
      )}
      {onOpenRoles === undefined ? null : (
        <ListRow
          leading={<RowIcon name="roles" />}
          primaryText={t('auth.roles.title')}
          secondaryText={t('auth.roles.settingsSummary')}
          onPress={onOpenRoles}
          testID="team.staff.roles"
        />
      )}
      {onOpenLimits === undefined ? null : (
        <ListRow
          leading={<RowIcon name="limits" />}
          primaryText={t('auth.limits.title')}
          secondaryText={t('auth.limits.settingsSummary')}
          onPress={onOpenLimits}
          testID="team.staff.limits"
        />
      )}
    </Rows>
  );
}

const styles = StyleSheet.create({
  rows: { marginHorizontal: -space.lg },
});
