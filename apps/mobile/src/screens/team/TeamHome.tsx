/**
 * TeamHome — Tim on the phone, opened from the account menu: Absensi, Gaji and Karyawan as one
 * place's sections, as the PC's sidebar shows them. Absensi and Gaji keep their own steps and publish
 * their back to the shell while one is open; Karyawan lists the colleagues' pages (Karyawan, PIN
 * karyawan, Jabatan, Batas wewenang), each opening on its own and coming back here.
 */
import { t } from '@bolusi/i18n';
import {
  AttendanceSurface,
  PayRuntimeProvider,
  PaySurface,
  tpay,
  type PayRuntime,
} from '@bolusi/modules/pay/screens';
import type { PlaceSections } from '@bolusi/modules/repair';
import { useToastScope, type DiscardGuard, type PlaceStep } from '@bolusi/modules/screen-kit';
import { AppShell, ListRow, Rows, SegmentedControl, space } from '@bolusi/ui';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import type { SurfaceNav } from '../../navigation/surface.js';
import { RowIcon } from '../settings/SettingsScreen.js';

type Section = PlaceSections['team'];

/** The colleagues' pages under Karyawan; each is there only for someone who may use it. */
export interface StaffPages {
  readonly onOpenStaff?: (() => void) | undefined;
  readonly onOpenStaffPins?: (() => void) | undefined;
  readonly onOpenRoles?: (() => void) | undefined;
  readonly onOpenLimits?: (() => void) | undefined;
  /** Colleagues whose PIN is locked here, said on "PIN karyawan". */
  readonly lockedStaffCount: number;
}

export interface TeamHomeProps {
  /** The sections the place map shows here. */
  readonly sections: readonly Section[];
  /** Absensi's and Gaji's runtime; null where the build has no pay. */
  readonly pay: PayRuntime | null;
  readonly staff: StaffPages;
  readonly now: () => number;
  readonly syncChip: ReactNode;
  readonly onBack: () => void;
  readonly onOpenSyncStatus: () => void;
  /** Published while a step is open, so hardware back closes it; null on a section's list. */
  readonly onRegisterSurfaceNav?: ((nav: SurfaceNav | null) => void) | undefined;
}

export function TeamHome({
  sections: shown,
  pay,
  staff,
  now,
  syncChip,
  onBack,
  onOpenSyncStatus,
  onRegisterSurfaceNav,
}: TeamHomeProps): React.JSX.Element {
  const [picked, setPicked] = useState<Section>(shown[0] ?? 'staff');
  // A section taken away (a grant changed) falls back to one still here.
  const section: Section = shown.includes(picked) ? picked : (shown[0] ?? 'staff');
  useToastScope(section);
  const [attendanceBack, setAttendanceBack] = useState<(() => void) | null>(null);
  const attendanceGuard = useRef<DiscardGuard | null>(null);
  const registerAttendanceGuard = useCallback((guard: DiscardGuard | null) => {
    attendanceGuard.current = guard;
  }, []);
  const registerAttendanceBack = useCallback((back: (() => void) | null) => {
    setAttendanceBack(() => back);
  }, []);
  const [payStep, setPayStep] = useState<PlaceStep | null>(null);
  const payGuard = useRef<DiscardGuard | null>(null);
  const registerPayGuard = useCallback((guard: DiscardGuard | null) => {
    payGuard.current = guard;
  }, []);

  useEffect(() => {
    const guarded =
      (guard: React.RefObject<DiscardGuard | null>) =>
      (proceed: () => void): void => {
        const current = guard.current;
        if (current === null) proceed();
        else current(proceed);
      };
    if (section === 'attendance' && attendanceBack !== null) {
      const leave = guarded(attendanceGuard);
      onRegisterSurfaceNav?.({
        handleBack: () => {
          leave(attendanceBack);
          return true;
        },
        requestLeave: leave,
      });
      return () => onRegisterSurfaceNav?.(null);
    }
    if (section === 'pay' && payStep !== null) {
      onRegisterSurfaceNav?.({
        handleBack: () => {
          payStep.back();
          return true;
        },
        requestLeave: guarded(payGuard),
        listBeside: payStep.listBeside,
      });
      return () => onRegisterSurfaceNav?.(null);
    }
    onRegisterSurfaceNav?.(null);
    return undefined;
  }, [onRegisterSurfaceNav, section, attendanceBack, payStep]);

  const label: Readonly<Record<Section, string>> = {
    attendance: tpay('pay.attendance.title'),
    pay: tpay('pay.place.title'),
    staff: t('auth.staff.title'),
  };
  const sections =
    shown.length > 1 ? (
      <View style={styles.sections}>
        <SegmentedControl<Section>
          options={shown.map((value) => ({ value, label: label[value] }))}
          value={section}
          onChange={setPicked}
          layout="sections"
          testID="team.sections"
        />
      </View>
    ) : undefined;
  const chrome = useMemo(() => ({ syncChip, avatar: null }), [syncChip]);
  // Only the section on show carries the switch, so it measures its labels where they are seen
  // and picks one layout for all three.
  const placeAt = useCallback(
    (at: Section) => ({
      title: t('core.nav.team'),
      sections: at === section ? sections : undefined,
      onOpenSyncStatus,
      onBack,
    }),
    [section, sections, onOpenSyncStatus, onBack],
  );

  return (
    <>
      {shown.includes('attendance') && pay !== null ? (
        <PayRuntimeProvider runtime={pay}>
          <View style={section === 'attendance' ? styles.fill : styles.hidden}>
            <AttendanceSurface
              chrome={chrome}
              place={placeAt('attendance')}
              now={now}
              onRegisterBack={registerAttendanceBack}
              onRegisterDiscardGuard={registerAttendanceGuard}
            />
          </View>
        </PayRuntimeProvider>
      ) : null}
      {shown.includes('pay') && pay !== null ? (
        <PayRuntimeProvider runtime={pay}>
          <View style={section === 'pay' ? styles.fill : styles.hidden}>
            <PaySurface
              chrome={chrome}
              place={placeAt('pay')}
              now={now}
              onRegisterPlaceStep={setPayStep}
              onRegisterDiscardGuard={registerPayGuard}
            />
          </View>
        </PayRuntimeProvider>
      ) : null}
      {section === 'staff' ? (
        <AppShell
          scrollable
          title={t('core.nav.team')}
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
      ) : null}
    </>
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
  fill: { flex: 1 },
  hidden: { display: 'none' },
  sections: { marginBottom: space.md },
  rows: { marginHorizontal: -space.lg },
});
