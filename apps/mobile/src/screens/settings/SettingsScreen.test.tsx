// The Settings DEVICE-INFO block renders its data, not blanks (design-system §8.x; task 94), and the
// NOTIFICATION rows hand off to the OS notification settings (api/04-push §5; D18 §1; task 59).
//
// ── WHY THIS FILE EXISTS ────────────────────────────────────────────────────────────────────────
// The device block is what a shop reads to an owner over the phone during a revocation (model.ts §3):
// device name, id, store, tenant. The reader lives in bootstrap/device-info.ts and is proven over a
// real DB in device-info.test.ts; this file proves the screen paints whatever DeviceInfo it is
// given onto the three rows.
//
// FALSIFIED (§2.11): hardcoding any device row's `primaryText`/`secondaryText` back to a literal (or
// blank) turns the "renders the identity" test RED; the blank control below is the positive control
// (T-14b) that keeps the first test honest — it proves the green comes from the DATA, not from a
// screen that happens to print "Kasir 1" unconditionally. The notification-row test is falsified the
// same way: point the row's onPress at a no-op and the "hands off to the deep-link" test reds.
//
// The values asserted are runtime DATA (a device id, an owner-typed name, server-supplied store /
// tenant names), NOT translatable copy — so reading them back is the never-blank check itself, not
// the label-echo assertion testing-guide T-4 forbids.
import { t } from '@bolusi/i18n';
import { fire, render, textsIn } from '../../../../../packages/ui/test/render.js';
import { useState, type ComponentProps } from 'react';
import { describe, expect, test, vi } from 'vitest';

import { SettingsScreen, type SettingsModuleSection } from './SettingsScreen.js';
import {
  MUTABLE_PUSH_CATEGORIES,
  type DeviceInfo,
  type MutablePushCategory,
} from '@bolusi/device/models/settings/model';

const ENROLLED: DeviceInfo = {
  deviceId: 'device-abc-123',
  deviceName: 'Kasir 1',
  storeName: 'Toko Jayapura',
  storeKind: 'store',
  tenantName: 'Bolusi Papua',
  platform: 'android',
  appVersion: '',
};

const BLANK: DeviceInfo = {
  deviceId: '',
  deviceName: '',
  storeName: '',
  storeKind: 'store',
  tenantName: '',
  platform: 'android',
  appVersion: '',
};

/** The screen as the app holds it: which section is open is the app's to keep. */
function Settings(
  props: Omit<ComponentProps<typeof SettingsScreen>, 'section' | 'onSection'>,
): React.JSX.Element {
  const [section, setSection] = useState<string | null>(null);
  return <SettingsScreen {...props} section={section} onSection={setSection} />;
}

function renderSettings(
  device: DeviceInfo,
  onOpenNotificationSettings: (category: MutablePushCategory | null) => void = vi.fn(),
) {
  return render(
    <Settings
      locale="id"
      onSelectLocale={vi.fn()}
      onOpenNotificationSettings={onOpenNotificationSettings}
      device={device}
      currentUser={{ id: 'user-1', name: 'Paulus Owner', roleKeys: ['owner'] }}
      onBack={vi.fn()}
      onOpenSwitcher={vi.fn()}
      onOpenChangePin={vi.fn()}
      syncChip="synced"
      pendingCount={0}
      onOpenSync={vi.fn()}
    />,
  );
}

/** The visible text of a row's primary/secondary line. `join('')` collapses the empty-child case. */
function lineText(screen: ReturnType<typeof renderSettings>, testID: string): string {
  return textsIn(screen.get(testID)).join('');
}

describe('the device-info block renders the enrolled identity (task 94)', () => {
  test('deviceName + deviceId, storeName + tenantName, and the platform all paint from the prop', () => {
    const screen = renderSettings(ENROLLED);

    expect(lineText(screen, 'settings-device-name')).toBe('Kasir 1');
    expect(lineText(screen, 'settings-device-id')).toBe('device-abc-123');
    expect(lineText(screen, 'settings-device-store')).toBe('Toko Jayapura');
    expect(lineText(screen, 'settings-device-tenant')).toBe('Bolusi Papua');
    expect(lineText(screen, 'settings-device-platform')).toBe('Android');
  });
});

describe('POSITIVE CONTROL: blank in ⇒ blank out (T-14b)', () => {
  test('an empty DeviceInfo renders empty rows — the screen shows its data, it does not invent it', () => {
    // Without this, the test above would still pass on a screen that printed "Kasir 1" unconditionally.
    // This proves the enrolled render is driven by the prop: hand blanks, get blanks. A blank block
    // means the device is unenrolled (the reader's honest empty state), not that the screen hardcodes.
    const screen = renderSettings(BLANK);

    expect(lineText(screen, 'settings-device-name')).toBe('');
    expect(lineText(screen, 'settings-device-id')).toBe('');
    expect(lineText(screen, 'settings-device-store')).toBe('');
    expect(lineText(screen, 'settings-device-tenant')).toBe('');
  });
});

describe('the screen title and section headers are distinct, correct labels (§129 item 1)', () => {
  // These compare each label against the WRONG key it used to reuse (not a hardcoded copy string) —
  // the fix moved each OFF a collision, and reverting any one site re-equals its old key → red.
  test('the screen title names the whole screen, not the language section it used to duplicate', () => {
    const screen = renderSettings(ENROLLED);
    const title = lineText(screen, 'settings-screen.title');
    expect(title).not.toBe('');
    // Bug: the AppShell title reused `core.settings.language`, duplicating the language section header.
    expect(title).not.toBe(t('core.settings.language'));
    expect(title).not.toBe(lineText(screen, 'settings-section-language'));
  });

  test('the notifications page is not titled as the device notification ROW in it', () => {
    const screen = renderSettings(ENROLLED);
    fire(screen.get('settings-notifications'), 'onPress');
    const notifHeader = lineText(screen, 'settings-screen.title');
    expect(notifHeader).not.toBe('');
    // Bug: the header reused `push.device.title` — the SAME string as the `device` category row below it.
    expect(notifHeader).not.toBe(lineText(screen, 'settings-notifications-device.primary'));
    expect(notifHeader).not.toBe(t('push.device.title'));
  });

  test('the device-info block is headed by a heading, not the enrollment CTA', () => {
    const screen = renderSettings(ENROLLED);
    const deviceHeader = lineText(screen, 'settings-section-device');
    expect(deviceHeader).not.toBe('');
    // Bug: the header reused `auth.enroll.title` ("Daftarkan Perangkat Ini") — an imperative CTA over
    // read-only info rows. Revert the site and this reds.
    expect(deviceHeader).not.toBe(t('auth.enroll.title'));
  });

  test('the Change PIN row opens the Change-PIN screen (task 186a)', () => {
    const onOpenChangePin = vi.fn();
    const screen = render(
      <Settings
        locale="id"
        onSelectLocale={vi.fn()}
        onOpenNotificationSettings={vi.fn()}
        device={ENROLLED}
        currentUser={{ id: 'user-1', name: 'Paulus Owner', roleKeys: ['owner'] }}
        onBack={vi.fn()}
        onOpenSwitcher={vi.fn()}
        onOpenChangePin={onOpenChangePin}
        syncChip="synced"
        pendingCount={0}
        onOpenSync={vi.fn()}
      />,
    );
    // Point it at a no-op and this reds — the row is the only production caller of the change flow.
    fire(screen.get('settings-change-pin'), 'onPress');
    expect(onOpenChangePin).toHaveBeenCalledTimes(1);
  });

  test('"Perangkat" shows under Usaha ONLY for someone who may block devices, and opens it', () => {
    const onOpenDevices = vi.fn();
    const owner = render(
      <Settings
        locale="id"
        onSelectLocale={vi.fn()}
        onOpenNotificationSettings={vi.fn()}
        device={ENROLLED}
        currentUser={{ id: 'user-1', name: 'Paulus Owner', roleKeys: ['owner'] }}
        onBack={vi.fn()}
        onOpenSwitcher={vi.fn()}
        onOpenChangePin={vi.fn()}
        onOpenDevices={onOpenDevices}
        syncChip="synced"
        pendingCount={0}
        onOpenSync={vi.fn()}
      />,
    );
    expect(lineText(owner, 'settings-part-business')).toBe(t('core.settings.business'));
    fire(owner.get('settings-devices'), 'onPress');
    expect(onOpenDevices).toHaveBeenCalledTimes(1);
    expect(renderSettings(ENROLLED).query('settings-devices')).toBeNull();
  });

  test('settings fall into Saya, Usaha and Perangkat ini; staff with nothing to set up see no Usaha', () => {
    const staff = renderSettings(ENROLLED);
    expect(lineText(staff, 'settings-part-you')).toBe(t('core.settings.you'));
    expect(lineText(staff, 'settings-part-device')).toBe(t('core.settings.thisDevice'));
    expect(staff.query('settings-part-business')).toBeNull();
  });

  test('the section headers are mutually distinct (no two sections share a label)', () => {
    const screen = renderSettings(ENROLLED);
    const headers = [
      lineText(screen, 'settings-section-language'),
      lineText(screen, 'settings-notifications.primary'),
      lineText(screen, 'settings-section-device'),
    ];
    expect(new Set(headers).size).toBe(3);
  });
});

describe('a business section of three or more settings is one row', () => {
  const onOpen = vi.fn();
  const onBack = vi.fn();
  const module = (testID: string, ...titles: readonly string[]): SettingsModuleSection => ({
    section: testID,
    icon: 'list',
    testID,
    rows: titles.map((title) => ({
      icon: 'list',
      title,
      summary: '',
      onOpen: () => onOpen(title),
      testID: `row-${title}`,
    })),
  });

  test('it names what it holds, opens on its own page, and back returns to Settings', () => {
    const screen = render(
      <Settings
        locale="id"
        onSelectLocale={vi.fn()}
        onOpenNotificationSettings={vi.fn()}
        device={ENROLLED}
        currentUser={{ id: 'user-1', name: 'Paulus Owner', roleKeys: ['owner'] }}
        onBack={onBack}
        onOpenSwitcher={vi.fn()}
        onOpenChangePin={vi.fn()}
        modules={[
          module('four', 'a', 'b', 'c', 'd'),
          module('three', 'e', 'f', 'g'),
          module('one', 'h'),
        ]}
        syncChip="synced"
        pendingCount={0}
        onOpenSync={vi.fn()}
      />,
    );
    expect(lineText(screen, 'four.secondary')).toBe('a, b, dan 2 lainnya');
    expect(lineText(screen, 'three.secondary')).toBe('e, f, g');
    // One setting is not worth a page of its own.
    expect(screen.query('row-h')).not.toBeNull();
    expect(screen.query('row-a')).toBeNull();

    fire(screen.get('four'), 'onPress');
    expect(lineText(screen, 'settings-screen.title')).toBe('four');
    expect(screen.query('settings-change-pin')).toBeNull();
    fire(screen.get('row-d'), 'onPress');
    expect(onOpen).toHaveBeenLastCalledWith('d');

    fire(screen.get('settings-screen.back'), 'onPress');
    expect(onBack).not.toHaveBeenCalled();
    expect(screen.query('settings-change-pin')).not.toBeNull();
  });
});

describe('the notification rows open the OS notification settings (api/04-push §5; D18 §1; task 59)', () => {
  test('pressing a category row hands off to the deep-link for THAT category', () => {
    // v0 muting is the OS's: the row does not toggle a mute flag (Android forbids it, iOS has no
    // channels — D18 §1), it deep-links to the platform screen the user owns. The screen's whole job
    // here is to route the press to `onOpenNotificationSettings(category)`.
    const onOpenNotificationSettings = vi.fn();
    const screen = renderSettings(ENROLLED, onOpenNotificationSettings);
    fire(screen.get('settings-notifications'), 'onPress');

    fire(screen.get('settings-notifications-conflict'), 'onPress');
    expect(onOpenNotificationSettings).toHaveBeenCalledTimes(1);
    expect(onOpenNotificationSettings).toHaveBeenLastCalledWith('conflict');

    fire(screen.get('settings-notifications-device'), 'onPress');
    expect(onOpenNotificationSettings).toHaveBeenCalledTimes(2);
    expect(onOpenNotificationSettings).toHaveBeenLastCalledWith('device');
  });

  test("the section says once, at its title, where muting lives, and opens all of the app's", () => {
    const onOpenNotificationSettings = vi.fn();
    const screen = renderSettings(ENROLLED, onOpenNotificationSettings);
    fire(screen.get('settings-notifications'), 'onPress');

    fire(screen.get('settings-notifications-open'), 'onPress');
    expect(onOpenNotificationSettings).toHaveBeenLastCalledWith(null);
    // The rows carry no repeated hint line; each is marked as one that opens somewhere.
    for (const category of MUTABLE_PUSH_CATEGORIES) {
      expect(screen.query(`settings-notifications-${category}.secondary`)).toBeNull();
      expect(screen.query(`settings-notifications-${category}.trailing`)).not.toBeNull();
    }
  });

  test('one row per VISIBLE category, and none for `sync` (§3: data-only, no channel)', () => {
    const screen = renderSettings(ENROLLED);
    fire(screen.get('settings-notifications'), 'onPress');

    for (const category of MUTABLE_PUSH_CATEGORIES) {
      expect(screen.query(`settings-notifications-${category}`)).not.toBeNull();
    }
    expect(screen.query('settings-notifications-sync')).toBeNull();
  });
});

describe("the pending chip announces THIS screen's unsent-op count (task 144 review)", () => {
  // The mirror of the SwitcherScreen guard: SettingsScreen also takes `syncChip` as a bare state and
  // builds the a11y label map itself, so it must thread its own `pendingCount` into the builder. A
  // screen that dropped that prop would announce a CONSTANT — the old `?? 0` default, "0 perubahan
  // belum terkirim" (0 unsent) — on a chip that is `pending` precisely because ops ARE unsent
  // (§6.3/§6.4). Copy is never asserted (T-4): only that two different counts yield two different
  // announcements, which a constant can never do. Hardcoding `{ pendingCount: 0 }` at
  // SettingsScreen.tsx:94 reds this.
  function pendingLabel(pendingCount: number): string {
    const screen = render(
      <Settings
        locale="id"
        onSelectLocale={vi.fn()}
        onOpenNotificationSettings={vi.fn()}
        device={ENROLLED}
        currentUser={{ id: 'user-1', name: 'Paulus Owner', roleKeys: ['owner'] }}
        onBack={vi.fn()}
        onOpenSwitcher={vi.fn()}
        onOpenChangePin={vi.fn()}
        syncChip="pending"
        pendingCount={pendingCount}
        onOpenSync={vi.fn()}
      />,
    );
    return screen.get('ui.syncChip').props['accessibilityLabel'];
  }

  test('a different count changes the announcement — the prop reaches the label, not a constant', () => {
    expect(pendingLabel(3)).not.toBe(pendingLabel(9));
  });
});

describe('renaming this phone', () => {
  test('is offered beside the name only to someone who may, and opens the rename', () => {
    expect(renderSettings(ENROLLED).query('settings-device-rename')).toBeNull();

    const onRenameDevice = vi.fn();
    const screen = render(
      <Settings
        locale="id"
        onSelectLocale={vi.fn()}
        onOpenNotificationSettings={vi.fn()}
        device={ENROLLED}
        currentUser={{ id: 'user-1', name: 'Paulus Owner', roleKeys: ['owner'] }}
        onBack={vi.fn()}
        onOpenSwitcher={vi.fn()}
        onOpenChangePin={vi.fn()}
        onRenameDevice={onRenameDevice}
        syncChip="synced"
        pendingCount={0}
        onOpenSync={vi.fn()}
      />,
    );
    fire(screen.get('settings-device-rename'), 'onPress');
    expect(onRenameDevice).toHaveBeenCalledOnce();
  });
});
