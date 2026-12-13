// Tim's Karyawan section on the phone: each colleague page shows only for someone who may use it,
// opens on a tap, and a locked colleague's PIN is said on its row.
import { t } from '@bolusi/i18n';
import { describe, expect, test, vi } from 'vitest';

import { fire, render, textsIn } from '../../../../../packages/ui/test/render.js';
import { TeamHome, type StaffPages } from './TeamHome.js';

function renderTeam(staff: StaffPages) {
  return render(
    <TeamHome
      sections={['staff']}
      pay={null}
      staff={staff}
      now={() => 0}
      syncChip={null}
      onBack={vi.fn()}
      onOpenSyncStatus={vi.fn()}
    />,
  );
}

describe('Tim › Karyawan', () => {
  test('each colleague page opens from its row, the locked PINs said on theirs', () => {
    const onOpenStaff = vi.fn();
    const onOpenStaffPins = vi.fn();
    const screen = renderTeam({ onOpenStaff, onOpenStaffPins, lockedStaffCount: 2 });
    fire(screen.get('team.staff.people'), 'onPress');
    fire(screen.get('team.staff.pins'), 'onPress');
    expect(onOpenStaff).toHaveBeenCalledTimes(1);
    expect(onOpenStaffPins).toHaveBeenCalledTimes(1);
    expect(textsIn(screen.get('team.staff.pins.secondary')).join('')).toBe(
      t('core.settings.staffPinsLocked', { count: 2 }),
    );
  });

  test('CONTROL: a page the person may not use has no row', () => {
    const screen = renderTeam({ onOpenStaffPins: vi.fn(), lockedStaffCount: 0 });
    expect(screen.query('team.staff.people')).toBeNull();
    expect(screen.query('team.staff.roles')).toBeNull();
    expect(screen.query('team.staff.limits')).toBeNull();
    expect(screen.get('team.staff.pins')).toBeTruthy();
  });
});
