/**
 * TeamHome — Tim on the phone, opened from the account menu: Absensi, Jadwal, Gaji, Karyawan and Riwayat
 * perubahan as one place's sections, as the PC's sidebar shows them. Absensi and Gaji keep their own steps and publish
 * their back to the shell while one is open; Karyawan lists the colleagues' pages (Karyawan, PIN
 * karyawan, Jabatan, Batas wewenang), each opening on its own and coming back here.
 */
import { t } from '@bolusi/i18n';
import { type AuditReader } from '@bolusi/modules/audit';
import { AuditLogScreen } from '@bolusi/modules/audit/screens';
import {
  AttendanceSurface,
  PayRuntimeProvider,
  PaySurface,
  tpay,
  WeekSurface,
  type PayRuntime,
} from '@bolusi/modules/pay/screens';
import type { PlaceSections } from '@bolusi/modules/repair';
import { LearnHere } from '@bolusi/modules/repair/screens';
import { useToastScope, type DiscardGuard, type PlaceStep } from '@bolusi/modules/screen-kit';
import { Shown } from '@bolusi/modules/screen-kit/screens/leave-step';
import { SegmentedControl, space } from '@bolusi/ui';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import type { SurfaceNav } from '../../navigation/surface.js';
import { TeamStaff, type StaffPages } from './TeamStaff.js';

export type { StaffPages } from './TeamStaff.js';

type Section = PlaceSections['team'];

export interface TeamHomeProps {
  /** The sections the place map shows here. */
  readonly sections: readonly Section[];
  /** The section to start on; the first when none is asked for. */
  readonly opensOn?: Section | null | undefined;
  /** Someone whose pay to show open in Gaji; back from them leaves Tim. */
  readonly payOf?: string | undefined;
  /** Whose pay shows in Gaji now; null on its list. */
  readonly onPayPerson?: ((userId: string | null) => void) | undefined;
  /** Absensi's and Gaji's runtime; null where the build has no pay. */
  readonly pay: PayRuntime | null;
  readonly staff: StaffPages;
  /** Reads Riwayat perubahan live from the server; there only where the section shows. */
  readonly audit?: AuditReader | undefined;
  readonly now: () => number;
  readonly syncChip: ReactNode;
  readonly onBack: () => void;
  readonly onOpenSyncStatus: () => void;
  /** Published while a step is open, so hardware back closes it; null on a section's list. */
  readonly onRegisterSurfaceNav?: ((nav: SurfaceNav | null) => void) | undefined;
}

export function TeamHome({
  sections: shown,
  opensOn = null,
  payOf,
  onPayPerson,
  pay,
  staff,
  audit,
  now,
  syncChip,
  onBack,
  onOpenSyncStatus,
  onRegisterSurfaceNav,
}: TeamHomeProps): React.JSX.Element {
  const [picked, setPicked] = useState<Section>(opensOn ?? shown[0] ?? 'staff');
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
  const [weekBack, setWeekBack] = useState<(() => void) | null>(null);
  const weekGuard = useRef<DiscardGuard | null>(null);
  const registerWeekGuard = useCallback((guard: DiscardGuard | null) => {
    weekGuard.current = guard;
  }, []);
  const registerWeekBack = useCallback((back: (() => void) | null) => {
    setWeekBack(() => back);
  }, []);
  const [payStep, setPayStep] = useState<PlaceStep | null>(null);
  // Riwayat perubahan's filter step, closed by back.
  const [auditFilterClose, setAuditFilterClose] = useState<(() => void) | null>(null);
  const registerAuditFilter = useCallback((close: (() => void) | null) => {
    setAuditFilterClose(() => close);
  }, []);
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
    const stepBack =
      section === 'attendance' ? attendanceBack : section === 'schedule' ? weekBack : null;
    if (stepBack !== null) {
      const leave = guarded(section === 'schedule' ? weekGuard : attendanceGuard);
      onRegisterSurfaceNav?.({
        handleBack: () => {
          leave(stepBack);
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
    if (section === 'audit' && auditFilterClose !== null) {
      onRegisterSurfaceNav?.({
        handleBack: () => {
          auditFilterClose();
          return true;
        },
        requestLeave: (proceed) => proceed(),
      });
      return () => onRegisterSurfaceNav?.(null);
    }
    onRegisterSurfaceNav?.(null);
    return undefined;
  }, [onRegisterSurfaceNav, section, attendanceBack, weekBack, payStep, auditFilterClose]);

  const label: Readonly<Record<Section, string>> = {
    attendance: tpay('pay.attendance.title'),
    schedule: tpay('pay.week.title'),
    pay: tpay('pay.place.title'),
    staff: t('auth.staff.title'),
    audit: t('auth.audit.title'),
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
        {section === 'audit' || section === 'schedule' ? null : <LearnHere page={section} />}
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
          <Shown when={section === 'attendance'}>
            <AttendanceSurface
              chrome={chrome}
              place={placeAt('attendance')}
              now={now}
              onRegisterBack={registerAttendanceBack}
              onRegisterDiscardGuard={registerAttendanceGuard}
            />
          </Shown>
        </PayRuntimeProvider>
      ) : null}
      {shown.includes('schedule') && pay !== null ? (
        <PayRuntimeProvider runtime={pay}>
          <Shown when={section === 'schedule'}>
            <WeekSurface
              chrome={chrome}
              place={placeAt('schedule')}
              now={now}
              onRegisterBack={registerWeekBack}
              onRegisterDiscardGuard={registerWeekGuard}
            />
          </Shown>
        </PayRuntimeProvider>
      ) : null}
      {shown.includes('pay') && pay !== null ? (
        <PayRuntimeProvider runtime={pay}>
          <Shown when={section === 'pay'}>
            <PaySurface
              openUserId={payOf}
              onReturn={onBack}
              onPerson={onPayPerson}
              chrome={chrome}
              place={placeAt('pay')}
              now={now}
              onRegisterPlaceStep={setPayStep}
              onRegisterDiscardGuard={registerPayGuard}
            />
          </Shown>
        </PayRuntimeProvider>
      ) : null}
      {section === 'staff' ? (
        <TeamStaff
          title={t('core.nav.team')}
          sections={sections}
          staff={staff}
          syncChip={syncChip}
          onBack={onBack}
        />
      ) : null}
      {section === 'audit' && audit !== undefined ? (
        <AuditLogScreen
          chrome={chrome}
          place={placeAt('audit')}
          read={audit}
          now={now}
          onFilterStep={registerAuditFilter}
        />
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  sections: { marginBottom: space.md },
});
