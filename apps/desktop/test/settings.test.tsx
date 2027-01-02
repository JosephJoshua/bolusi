// The PC's Settings over the offline core: which pages each person gets, and that every change goes
// to the core as the person signed in (their own PIN, a colleague's PIN, "Karyawan") or through the
// repair commands (intake lists, cancellation fees, slips), asking before unsaved changes are lost.
import {
  ApprovalPinError,
  DomainError,
  PasswordChangeError,
  PIN_HARD_LOCK_THRESHOLD,
  PLATFORM_PERMISSION,
  RuleRefusal,
  StaffAdminError,
  type LimitAmounts,
  type StaffDirectory,
} from '@bolusi/core';
import type { DeviceList, DeviceRow } from '@bolusi/device/models/devices/model';
import type { PinTargetUser } from '@bolusi/device/models/pin/pin-target';
import { initI18n } from '@bolusi/i18n';
import { REPAIR_PERMISSION } from '@bolusi/modules/repair';
import { PRESET_ROLE_ABILITIES, permissionsFor } from '@bolusi/modules/roles';
import { registerRepairCatalog } from '@bolusi/modules/repair/desktop';
import enRepairCatalog from '@bolusi/modules/repair/i18n/en.json';
import idRepairCatalog from '@bolusi/modules/repair/i18n/id.json';
import { TooltipProvider } from '@bolusi/ui-web';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { CoreView } from '../src/renderer/use-core.js';

import { ALL, FakeCore, OWNER, ready, session, signedIn, TECH } from './fake-core.js';
import { onBoard, openPlace } from './desk.js';

let core: FakeCore;

vi.mock('../src/renderer/use-core.js', async () => {
  const { useSyncExternalStore } = await import('react');
  const { followLocale } = await import('../src/renderer/core-client.js');
  return {
    useCore: (): CoreView => {
      const state = useSyncExternalStore(
        (listener) => core.subscribe(listener),
        () => core.state,
      );
      followLocale(state);
      return { mode: 'live', client: core.client, state };
    },
  };
});

const { App } = await import('../src/renderer/App.js');
const { ApprovalPinSetupDialog, useDecisionPrompt } =
  await import('../src/renderer/approval-pin.js');

const CASHIER_GRANTS = [
  REPAIR_PERMISSION.read,
  REPAIR_PERMISSION.intake,
  REPAIR_PERMISSION.handover,
];

const DIRECTORY: StaffDirectory = {
  roles: [
    {
      id: 'r-cashier',
      key: 'cashier',
      custom: false,
      permissionIds: [],
      ownerRole: false,
      limits: null,
    },
    {
      id: 'r-tech',
      key: 'technician',
      custom: false,
      permissionIds: [],
      ownerRole: false,
      limits: null,
    },
    {
      id: 'r-owner',
      key: 'store_owner',
      custom: false,
      permissionIds: [],
      ownerRole: true,
      limits: null,
    },
  ],
  members: [
    {
      id: OWNER.id,
      name: OWNER.name,
      active: true,
      roleKeys: ['main_owner'],
      roleIds: ['r-main'],
      owner: true,
      hasPin: true,
    },
    {
      id: TECH.id,
      name: TECH.name,
      active: true,
      roleKeys: ['technician'],
      roleIds: ['r-tech'],
      owner: false,
      hasPin: true,
    },
  ],
};

const TARGETS: readonly PinTargetUser[] = [
  { id: OWNER.id, name: OWNER.name, roleKeys: ['main_owner'], lockedOut: false },
  { id: TECH.id, name: TECH.name, roleKeys: ['technician'], lockedOut: true },
];

function renderApp(): void {
  render(
    <TooltipProvider>
      <App />
    </TooltipProvider>,
  );
}

const byTestId = (id: string): HTMLElement => screen.getByTestId(id);

/** Types a PIN and waits until the pad has taken it: at this speed it might be a barcode. */
async function typePin(pin: string): Promise<void> {
  for (const key of pin) fireEvent.keyDown(window, { key });
  await new Promise((resolve) => setTimeout(resolve, 110));
  // The next step's pad is drawn empty in the same render that takes this PIN.
  await waitFor(() => expect(document.querySelector('[data-filled="6"]')).toBeNull());
}

/** The colleagues' pages, which are Tim's Karyawan rather than Pengaturan's. */
const STAFF_PAGES = new Set(['staff', 'staffPins', 'limits', 'roles']);

async function openSettings(page?: string): Promise<void> {
  await screen.findByTestId('desktop.shell');
  if (page !== undefined && STAFF_PAGES.has(page)) {
    await openStaff();
  } else {
    fireEvent.click(byTestId('nav.settings'));
    await screen.findByTestId('desktop.settings.nav');
  }
  if (page !== undefined) fireEvent.click(byTestId(`desktop.settings.nav.${page}`));
}

/** Tim › Karyawan: the colleagues' pages down the left. */
async function openStaff(): Promise<void> {
  // Karyawan opens on the list of people.
  core.answers['staff.list'] ??= () => DIRECTORY;
  await screen.findByTestId('desktop.shell');
  await openPlace('Tim');
  fireEvent.click(await screen.findByTestId('nav.team'));
  await screen.findByTestId('desktop.settings.nav');
}

function callsTo(method: string): unknown[][] {
  return core.calls.filter((call) => call.method === method).map((call) => call.args);
}

beforeEach(() => {
  window.localStorage.clear();
  initI18n({ locale: 'id' });
  registerRepairCatalog({ id: idRepairCatalog, en: enRepairCatalog });
});
afterEach(cleanup);

describe('Settings on the PC', () => {
  it('finds a page by part of its name, its group or what stands on it', async () => {
    core = new FakeCore(ready({ session: session(signedIn(OWNER, ALL)) }));
    renderApp();
    await openSettings();
    const shown = (): string[] =>
      within(byTestId('desktop.settings.nav'))
        .getAllByRole('button')
        .map((button) => button.firstElementChild?.textContent ?? '');
    const all = shown().length;
    const find = (typed: string): void => {
      fireEvent.change(byTestId('desktop.settings.find'), { target: { value: typed } });
    };
    find('biaya batal');
    expect(shown()).toEqual(['Biaya pembatalan']);
    find('printer');
    expect(shown()).toEqual(['Printer, kamera, bahasa']);
    // By what a page is for, as the phone says it.
    find('dicuri');
    expect(shown()).toEqual(['Perangkat']);
    // What matched stands under the name.
    find('dicuri');
    expect(byTestId('desktop.settings.nav.devices').textContent).toContain('dicuri');
    // A colleague's page is Tim's.
    find('wewenang');
    expect(byTestId('desktop.settings.inTeam').textContent).toContain('Tim › Karyawan');
    expect(byTestId('desktop.settings.inTeam.limits')).toBeTruthy();
    find('pin karyawan');
    expect(byTestId('desktop.settings.inTeam.staff')).toBeTruthy();
    find('zzz');
    expect(screen.queryByTestId('desktop.settings.nav')).toBeNull();
    expect(byTestId('desktop.settings.none')).toBeTruthy();
    find('');
    expect(shown()).toHaveLength(all);
    find('pin karyawan');
    core.answers['session.listPinTargets'] = () => TARGETS;
    fireEvent.click(byTestId('desktop.settings.inTeam.staffPins'));
    const tab = await screen.findByTestId('desktop.settings.nav.staffPins');
    expect(tab.getAttribute('aria-selected')).toBe('true');
  });

  it("gives an owner the store's people and repair settings, a cashier only their own", async () => {
    core = new FakeCore(ready({ session: session(signedIn(OWNER, ALL)) }));
    renderApp();
    // The store's people are Tim's Karyawan.
    await openStaff();
    const people = byTestId('desktop.settings.nav');
    for (const page of ['staff', 'staffPins', 'limits', 'roles']) {
      expect(within(people).getByTestId(`desktop.settings.nav.${page}`)).toBeTruthy();
    }
    await openSettings();
    const nav = byTestId('desktop.settings.nav');
    // ...and none of them in Pengaturan.
    expect(within(nav).queryByTestId('desktop.settings.nav.staff')).toBeNull();
    for (const page of [
      'account',
      'devices',
      'fees',
      'uncollected',
      'slip',
      'options.checks',
      'options.readyBy',
      'computer',
    ]) {
      expect(within(nav).getByTestId(`desktop.settings.nav.${page}`)).toBeTruthy();
    }
    cleanup();

    core = new FakeCore(
      ready({
        session: session({
          ...signedIn(TECH, CASHIER_GRANTS),
          canUnlock: false,
          canReset: false,
          canManageStaff: false,
          canSetLimits: false,
          canRenameDevice: false,
          canBlockDevices: false,
          tenantAdmin: false,
        }),
      }),
    );
    renderApp();
    await openSettings();
    const items = within(byTestId('desktop.settings.nav'))
      .getAllByRole('button')
      .map((button) => button.getAttribute('data-testid'));
    expect(items).toEqual(['desktop.settings.nav.account', 'desktop.settings.nav.computer']);
  });

  const row = (id: string, name: string, more: Partial<DeviceRow> = {}): DeviceRow => ({
    id,
    name,
    detail: 'Perangkat toko · disinkronkan 5 menit lalu',
    whose: 'Perangkat toko',
    when: 'Disinkronkan 5 menit lalu',
    isThis: false,
    mayMove: false,
    fullName: name,
    blocked: false,
    lastSyncAt: Date.UTC(2026, 10, 25, 1, 0),
    ...more,
  });

  it('blocks a lost device as the owner, after a confirmation naming its last sync', async () => {
    core = new FakeCore(ready({ session: session(signedIn(OWNER, ALL)) }));
    let blocked = false;
    core.answers['devices.list'] = (): DeviceList => ({
      waiting: [],
      active: [
        row('d-pc', 'PC Kasir', { isThis: true }),
        ...(blocked ? [] : [row('d-hp', 'HP Ani')]),
      ],
      elsewhere: [],
      blocked: blocked ? [row('d-hp', 'HP Ani', { blocked: true })] : [],
    });
    core.answers['devices.block'] = () => {
      blocked = true;
    };
    renderApp();
    await openSettings('devices');
    await screen.findByTestId('desktop.settings.devices.row.d-hp');
    // The PC in hand has nothing to press.
    expect(within(byTestId('desktop.settings.devices.row.d-pc')).queryByRole('button')).toBeNull();

    fireEvent.click(byTestId('desktop.settings.devices.block.d-hp'));
    const confirm = await screen.findByTestId('desktop.settings.devices.confirm');
    expect(confirm.textContent).toContain('Terakhir disinkronkan');
    expect(callsTo('devices.block')).toEqual([]);
    fireEvent.click(within(confirm).getByRole('button', { name: 'Blokir' }));

    await screen.findByText('HP Ani sudah diblokir.');
    expect(callsTo('devices.block')).toEqual([[OWNER.id, 'd-hp']]);
    expect(screen.queryByTestId('desktop.settings.devices.block.d-hp')).toBeNull();
  });

  it('moves this PC to another store only after a confirmation, and not while work is unsent', async () => {
    core = new FakeCore(ready({ session: session(signedIn(OWNER, ALL)) }));
    core.answers['devices.list'] = (): DeviceList => ({
      waiting: [],
      active: [row('d-pc', 'PC Kasir', { isThis: true, mayMove: true })],
      elsewhere: [{ storeId: 's-2', storeName: 'Toko Abepura', rows: [row('d-abe', 'PC Kasir')] }],
      blocked: [],
    });
    core.answers['devices.move'] = () => ({ unsent: 2, refused: 0 });
    renderApp();
    await openSettings('devices');
    await screen.findByText('Toko Abepura');
    expect(byTestId('desktop.settings.devices.block.d-abe')).toBeTruthy();
    fireEvent.click(byTestId('desktop.settings.devices.move'));
    const confirm = await screen.findByTestId('desktop.settings.devices.moveConfirm');
    expect(callsTo('devices.move')).toEqual([]);
    fireEvent.click(within(confirm).getByRole('button', { name: 'Hapus dan pindahkan' }));
    await screen.findByText(/2 catatan atau foto belum terkirim/);
    expect(callsTo('devices.move')).toEqual([[OWNER.id]]);
  });

  it('says a device may be blocked already when the answer never came', async () => {
    core = new FakeCore(ready({ session: session(signedIn(OWNER, ALL)) }));
    core.answers['devices.list'] = () => ({
      waiting: [],
      active: [row('d-hp', 'HP Ani')],
      elsewhere: [],
      blocked: [],
    });
    core.answers['devices.block'] = () => Promise.reject(new StaffAdminError('offline'));
    renderApp();
    await openSettings('devices');
    fireEvent.click(await screen.findByTestId('desktop.settings.devices.block.d-hp'));
    const confirm = await screen.findByTestId('desktop.settings.devices.confirm');
    fireEvent.click(within(confirm).getByRole('button', { name: 'Blokir' }));
    await screen.findByText('Tidak ada internet. Perangkat mungkin sudah diblokir. Coba lagi.');
  });

  it('says a device list needs the internet, and offers to try again', async () => {
    core = new FakeCore(ready({ session: session(signedIn(OWNER, ALL)) }));
    core.answers['devices.list'] = () => Promise.reject(new StaffAdminError('offline'));
    renderApp();
    await openSettings('devices');
    const error = await screen.findByTestId('desktop.settings.devices.error');
    expect(error.textContent).toContain('Tidak ada internet');
  });

  it('counts the locked colleagues beside "PIN karyawan"', async () => {
    core = new FakeCore(
      ready({
        session: session({
          ...signedIn(OWNER, ALL),
          pinRows: {
            [TECH.id]: {
              userId: TECH.id,
              deviceId: 'd-1',
              consecutiveFailures: PIN_HARD_LOCK_THRESHOLD,
              windowStartedAt: 1,
              notBefore: null,
            },
          },
        }),
      }),
    );
    renderApp();
    await openStaff();
    expect(byTestId('desktop.settings.nav.staffPins').textContent).toContain('1 terkunci');
  });

  it('changes the PIN as the person signed in, and says a wrong current PIN', async () => {
    core = new FakeCore(ready({ session: session(signedIn(TECH, CASHIER_GRANTS)) }));
    let attempt = 0;
    core.answers['session.changePin'] = () => {
      attempt += 1;
      if (attempt === 1) return Promise.reject(new DomainError('NOT_AUTHENTICATED'));
      return Promise.resolve();
    };
    renderApp();
    await openSettings();
    fireEvent.click(byTestId('desktop.settings.changePin'));
    await screen.findByTestId('desktop.changePin');
    await typePin('571938');
    await typePin('593026');
    await typePin('593026');
    await waitFor(() =>
      expect(byTestId('desktop.changePin.message').textContent).toBe('PIN lama salah. Coba lagi.'),
    );
    await typePin('274816');
    await typePin('639174');
    await typePin('639174');
    await screen.findByTestId('desktop.changePin.done');
    expect(callsTo('session.changePin')).toEqual([
      [TECH.id, '571938', '593026'],
      [TECH.id, '274816', '639174'],
    ]);
  });

  it("changes the main owner's account password, and says a wrong current one", async () => {
    core = new FakeCore(ready({ session: session(signedIn(OWNER, ALL)) }));
    let calls = 0;
    core.answers['account.changePassword'] = () => {
      calls += 1;
      return calls === 1
        ? Promise.reject(new PasswordChangeError('wrongPassword'))
        : Promise.resolve(undefined);
    };
    renderApp();
    await openSettings();
    fireEvent.click(byTestId('desktop.settings.changePassword'));
    const type = (field: string, value: string): void => {
      fireEvent.change(byTestId(`desktop.changePassword.${field}`), { target: { value } });
    };
    await screen.findByTestId('desktop.changePassword');

    // A short or mistyped new password is not sent.
    type('current', 'sandi-lama-salah');
    type('next', 'pendek');
    type('repeat', 'lain');
    fireEvent.click(byTestId('desktop.changePassword.save'));
    expect(byTestId('desktop.changePassword').textContent).toContain('Minimal 10 karakter.');
    expect(byTestId('desktop.changePassword').textContent).toContain(
      'Kata sandi baru tidak cocok. Ketik ulang.',
    );
    expect(callsTo('account.changePassword')).toEqual([]);

    type('next', 'kata sandi baru saya');
    type('repeat', 'kata sandi baru saya');
    fireEvent.click(byTestId('desktop.changePassword.save'));
    await screen.findByText('Kata sandi saat ini salah.');

    type('current', 'sandi-lama-benar');
    fireEvent.click(byTestId('desktop.changePassword.save'));
    await screen.findByTestId('desktop.changePassword.done');
    expect(callsTo('account.changePassword')).toEqual([
      [OWNER.id, 'sandi-lama-salah', 'kata sandi baru saya'],
      [OWNER.id, 'sandi-lama-benar', 'kata sandi baru saya'],
    ]);
  });

  it('offers no account password to someone who is not the main owner', async () => {
    core = new FakeCore(
      ready({ session: session({ ...signedIn(TECH, CASHIER_GRANTS), tenantAdmin: false }) }),
    );
    renderApp();
    await openSettings();
    expect(screen.queryByTestId('desktop.settings.changePassword')).toBeNull();
  });

  it('never saves a new PIN whose repeat did not match', async () => {
    core = new FakeCore(ready({ session: session(signedIn(TECH, CASHIER_GRANTS)) }));
    renderApp();
    await openSettings();
    fireEvent.click(byTestId('desktop.settings.changePin'));
    await screen.findByTestId('desktop.changePin');
    await typePin('571938');
    await typePin('593026');
    await typePin('361548');
    await waitFor(() =>
      expect(byTestId('desktop.changePin.message').textContent).toContain('tidak sama'),
    );
    expect(callsTo('session.changePin')).toEqual([]);
  });

  it("unlocks a colleague's PIN after asking, then has them type a new one", async () => {
    core = new FakeCore(ready({ session: session(signedIn(OWNER, ALL)) }));
    core.answers['session.listPinTargets'] = () => TARGETS;
    renderApp();
    await openSettings('staffPins');
    // The owner is not on their own list: their PIN is under "Akun".
    await screen.findByTestId(`desktop.settings.staffPins.row.${TECH.id}`);
    expect(screen.queryByTestId(`desktop.settings.staffPins.row.${OWNER.id}`)).toBeNull();

    fireEvent.click(byTestId(`desktop.settings.staffPins.unlock.${TECH.id}`));
    fireEvent.click(await screen.findByTestId('desktop.settings.staffPins.unlockConfirm.confirm'));
    await screen.findByText('Budi Santoso bisa masuk lagi.');
    expect(callsTo('session.clearLockout')).toEqual([[OWNER.id, TECH.id]]);

    fireEvent.click(byTestId(`desktop.settings.staffPins.reset.${TECH.id}`));
    fireEvent.click(await screen.findByTestId('desktop.resetPin.proceed'));
    await typePin('482915');
    await typePin('482915');
    await screen.findByTestId('desktop.resetPin.done');
    expect(callsTo('session.resetPin')).toEqual([[OWNER.id, TECH.id, '482915']]);
  });

  it('lets an owner change their own name from their row', async () => {
    core = new FakeCore(ready({ session: session(signedIn(OWNER, ALL)) }));
    core.answers['staff.list'] = () => DIRECTORY;
    core.answers['staff.update'] = () => undefined;
    renderApp();
    await openSettings('staff');
    fireEvent.click(await screen.findByTestId(`desktop.settings.staff.open.${OWNER.id}`));
    const name = await screen.findByTestId('desktop.staff.own.name');
    expect(screen.queryByTestId('desktop.staff.edit')).toBeNull();
    fireEvent.change(name, { target: { value: 'Yosua W.' } });
    fireEvent.click(byTestId('desktop.staff.own.save'));
    await waitFor(() =>
      expect(callsTo('staff.update')).toEqual([[OWNER.id, OWNER.id, { name: 'Yosua W.' }]]),
    );
    await waitFor(() => expect(screen.queryByTestId('desktop.staff.own')).toBeNull());
  });

  it('puts a changed preset role back to how a new business starts, once saved', async () => {
    core = new FakeCore(ready({ session: session(signedIn(OWNER, ALL)) }));
    core.answers['staff.list'] = () => DIRECTORY;
    core.answers['staff.updateRole'] = () => undefined;
    renderApp();
    await openSettings('roles');
    fireEvent.click(await screen.findByTestId('desktop.settings.roles.open.r-tech'));
    fireEvent.click(await screen.findByTestId('desktop.roles.toPreset'));
    expect(screen.queryByTestId('desktop.roles.toPreset')).toBeNull();
    fireEvent.click(byTestId('desktop.roles.save'));
    await waitFor(() => expect(callsTo('staff.updateRole')).toHaveLength(1));
    const [, roleId, change] = callsTo('staff.updateRole')[0] as [
      string,
      string,
      { switchOn: readonly string[] },
    ];
    expect(roleId).toBe('r-tech');
    expect(new Set(change.switchOn)).toEqual(new Set(PRESET_ROLE_ABILITIES.technician));
  });

  it('offers nothing for someone who works at a store this owner does not run, and says who can', async () => {
    core = new FakeCore(
      ready({ session: session({ ...signedIn(OWNER, ALL), tenantAdmin: false }) }),
    );
    core.answers['session.listPinTargets'] = () =>
      TARGETS.map((user) => (user.id === TECH.id ? { ...user, alsoAt: ['Toko Dua'] } : user));
    core.answers['staff.list'] = () => ({
      ...DIRECTORY,
      members: DIRECTORY.members.map((one) =>
        one.id === TECH.id ? { ...one, elsewhere: { stores: ['Toko Dua'], managers: [] } } : one,
      ),
    });
    renderApp();
    await openSettings('staffPins');
    const row = await screen.findByTestId(`desktop.settings.staffPins.row.${TECH.id}`);
    expect(within(row).queryByRole('button')).toBeNull();
    expect(row.textContent).toContain('Hanya pemilik utama atau pemilik semua toko itu');

    fireEvent.click(byTestId('desktop.settings.nav.staff'));
    fireEvent.click(await screen.findByTestId(`desktop.settings.staff.open.${TECH.id}`));
    const page = await screen.findByTestId('desktop.staff.readOnly');
    expect(page.textContent).toContain('Hanya pemilik utama atau pemilik semua toko itu');
    expect(screen.queryByTestId('desktop.staff.edit')).toBeNull();
  });

  it('asks before “Akses web”, a first PIN or another store drops changes not saved', async () => {
    core = new FakeCore(ready({ session: session(signedIn(OWNER, ALL)) }));
    core.answers['staff.list'] = () => ({
      ...DIRECTORY,
      members: DIRECTORY.members.map((one) =>
        one.id === TECH.id ? { ...one, hasPin: false } : one,
      ),
    });
    core.answers['staff.webLogin.read'] = () => null;
    renderApp();
    await openSettings('staff');
    fireEvent.click(await screen.findByTestId(`desktop.settings.staff.open.${TECH.id}`));
    const rename = (): void => {
      fireEvent.change(byTestId('desktop.staff.edit.name'), { target: { value: 'Budi S.' } });
    };
    rename();
    fireEvent.click(await screen.findByTestId('desktop.staff.edit.web.set'));
    fireEvent.click(await screen.findByTestId('desktop.staff.discard.cancel'));
    expect(screen.queryByTestId('desktop.staff.web')).toBeNull();
    expect((byTestId('desktop.staff.edit.name') as HTMLInputElement).value).toBe('Budi S.');

    fireEvent.click(byTestId('desktop.staff.edit.web.set'));
    fireEvent.click(await screen.findByTestId('desktop.staff.discard.confirm'));
    fireEvent.click(
      within(await screen.findByTestId('desktop.staff.web')).getByRole('button', {
        name: 'Kembali',
      }),
    );
    // Back on the person's page, which holds what is saved.
    const name = (await screen.findByTestId('desktop.staff.edit.name')) as HTMLInputElement;
    expect(name.value).toBe(TECH.name);

    rename();
    fireEvent.click(byTestId('desktop.staff.edit.makePin'));
    expect(screen.queryByTestId('desktop.resetPin')).toBeNull();
    fireEvent.click(await screen.findByTestId('desktop.staff.discard.confirm'));
    await screen.findByTestId('desktop.resetPin');
  });

  it('names a store device that has not synced since before deactivating someone, then goes ahead', async () => {
    core = new FakeCore(ready({ session: session(signedIn(OWNER, ALL)) }));
    core.answers['staff.list'] = () => DIRECTORY;
    const lastContactAt = new Date(2026, 11, 9, 8, 12).getTime();
    core.answers['staff.beforeLeaving'] = () => ({
      devices: [{ id: 'd-pc', storeId: 's-1', name: 'Komputer kasir', lastContactAt }],
      holds: [],
    });
    core.answers['staff.setActive'] = () => undefined;
    renderApp();
    await openSettings('staff');
    fireEvent.click(await screen.findByTestId(`desktop.settings.staff.open.${TECH.id}`));
    fireEvent.click(await screen.findByTestId('desktop.staff.deactivate'));
    const confirm = await screen.findByTestId('desktop.staff.deactivateConfirm');
    await waitFor(() =>
      expect(confirm.textContent).toContain('Komputer kasir belum disinkronkan sejak'),
    );
    expect(confirm.textContent).toContain('Karyawan ini tidak bisa masuk lagi');
    expect(callsTo('staff.beforeLeaving')).toEqual([[OWNER.id, TECH.id]]);
    fireEvent.click(within(confirm).getByRole('button', { name: 'Nonaktifkan' }));
    await waitFor(() => expect(callsTo('staff.setActive')).toEqual([[OWNER.id, TECH.id, false]]));
  });

  describe('with two stores', () => {
    const WORKPLACES = {
      homeStoreId: 's-1',
      stores: [
        { id: 's-1', name: 'Toko Sorong' },
        { id: 's-2', name: 'Toko Manokwari' },
      ],
      people: [
        { id: TECH.id, name: TECH.name, roleIds: ['r-tech'], storeIds: ['s-1'] },
        { id: 'u-far', name: 'Melki Wonda', roleIds: ['r-tech'], storeIds: ['s-2'] },
      ],
    };
    beforeEach(() => {
      core = new FakeCore(ready({ session: session(signedIn(OWNER, ALL)) }));
      core.answers['staff.list'] = () => DIRECTORY;
      core.answers['staff.workplaces'] = () => WORKPLACES;
      core.answers['staff.update'] = () => undefined;
    });

    it('moves someone to the other store after saying what that takes, and only its own devices', async () => {
      const device = (id: string, storeId: string, name: string) => ({
        id,
        storeId,
        name,
        lastContactAt: null,
      });
      core.answers['staff.beforeLeaving'] = () => ({
        devices: [
          device('d-1', 's-1', 'Komputer Sorong'),
          device('d-2', 's-2', 'Komputer Manokwari'),
        ],
        holds: [],
      });
      renderApp();
      await openSettings('staff');
      fireEvent.click(await screen.findByTestId(`desktop.settings.staff.open.${TECH.id}`));
      fireEvent.click(
        within(await screen.findByTestId('desktop.staff.place.s-1')).getByRole('checkbox'),
      );
      fireEvent.click(await screen.findByTestId('desktop.staff.edit.save'));
      // Nobody is left without a place to work.
      expect((await screen.findByTestId('desktop.staff.places')).textContent).toContain(
        'Pilih tempat kerja dulu.',
      );
      fireEvent.click(within(screen.getByTestId('desktop.staff.place.s-2')).getByRole('checkbox'));
      fireEvent.click(screen.getByTestId('desktop.staff.edit.save'));
      const confirm = await screen.findByTestId('desktop.staff.moveConfirm');
      await waitFor(() => expect(confirm.textContent).toContain('Komputer Sorong belum pernah'));
      expect(confirm.textContent).not.toContain('Komputer Manokwari');
      expect(callsTo('staff.update')).toEqual([]);
      expect(confirm.textContent).toContain(`Pindahkan ${TECH.name} ke Toko Manokwari?`);
      fireEvent.click(within(confirm).getByRole('button', { name: 'Pindahkan' }));
      await waitFor(() =>
        expect(callsTo('staff.update')).toEqual([[OWNER.id, TECH.id, { storeIds: ['s-2'] }]]),
      );
      await screen.findByText(`${TECH.name} sekarang bekerja di Toko Manokwari.`);
    });

    it('has someone of the other store work here too, without adding them again', async () => {
      renderApp();
      await openSettings('staff');
      fireEvent.click(await screen.findByTestId('desktop.settings.staff.add'));
      // A name already typed is asked about first.
      const name = await screen.findByTestId('desktop.staff.add.name');
      fireEvent.change(name, { target: { value: 'Yuli' } });
      fireEvent.click(await screen.findByTestId('desktop.staff.elsewhere'));
      expect(screen.queryByTestId('desktop.staff.elsewhere.u-far')).toBeNull();
      fireEvent.click(await screen.findByTestId('desktop.staff.discard.confirm'));
      const row = await screen.findByTestId('desktop.staff.elsewhere.u-far');
      expect(row.textContent).toContain('Toko Manokwari');
      fireEvent.click(row);
      fireEvent.click(await screen.findByTestId('desktop.staff.edit.save'));
      await waitFor(() =>
        expect(callsTo('staff.update')).toEqual([
          [OWNER.id, 'u-far', { storeIds: ['s-2', 's-1'] }],
        ]),
      );
      expect(callsTo('staff.create')).toEqual([]);
    });
  });

  it('adds a person, offers their first PIN, and says when the PC is offline', async () => {
    core = new FakeCore(ready({ session: session(signedIn(OWNER, ALL)) }));
    let directory = DIRECTORY;
    core.answers['staff.list'] = () => directory;
    let online = false;
    core.answers['staff.create'] = (_userId, draft) => {
      if (!online) return Promise.reject(new StaffAdminError('offline'));
      const { name, roleIds } = draft as { name: string; roleIds: string[] };
      directory = {
        ...directory,
        members: [
          ...directory.members,
          {
            id: 'u-new',
            name,
            active: true,
            roleKeys: ['cashier'],
            roleIds,
            owner: false,
            hasPin: false,
          },
        ],
      };
      return { userId: 'u-new' };
    };
    renderApp();
    await openSettings('staff');
    fireEvent.click(await screen.findByTestId('desktop.settings.staff.add'));
    const dialog = await screen.findByTestId('desktop.staff.add');

    // Nothing is sent before the form is right.
    fireEvent.click(byTestId('desktop.staff.add.save'));
    expect(dialog.textContent).toContain('Tulis nama dulu.');
    fireEvent.change(byTestId('desktop.staff.add.name'), { target: { value: 'Maria Kambu' } });
    fireEvent.click(byTestId('desktop.staff.add.save'));
    expect(dialog.textContent).toContain('Pilih jabatan dulu.');
    expect(callsTo('staff.create')).toEqual([]);

    fireEvent.click(within(byTestId('desktop.staff.add.role.cashier')).getByRole('checkbox'));
    fireEvent.click(byTestId('desktop.staff.add.save'));
    await screen.findByText(/Tidak ada internet/);

    online = true;
    fireEvent.click(byTestId('desktop.staff.add.save'));
    await screen.findByTestId('desktop.staff.added');
    expect(callsTo('staff.create').at(-1)).toEqual([
      OWNER.id,
      { name: 'Maria Kambu', roleIds: ['r-cashier'] },
    ]);
    fireEvent.click(byTestId('desktop.staff.added.makePin'));
    expect((await screen.findByTestId('desktop.resetPin')).textContent).toContain('Maria Kambu');
  });

  it('sets a manager’s limits as the owner signed in, and says when the PC is offline', async () => {
    core = new FakeCore(ready({ session: session(signedIn(OWNER, ALL)) }));
    let directory: StaffDirectory = {
      ...DIRECTORY,
      roles: [
        ...DIRECTORY.roles,
        {
          id: 'r-manager',
          key: 'manager',
          custom: false,
          permissionIds: [],
          ownerRole: false,
          limits: { perRecord: 50_000, perDay: 200_000 },
        },
      ],
    };
    core.answers['staff.list'] = () => directory;
    let online = false;
    core.answers['staff.setLimits'] = (_userId, roleId, limits) => {
      if (!online) return Promise.reject(new StaffAdminError('offline'));
      directory = {
        ...directory,
        roles: directory.roles.map((role) =>
          role.id === roleId ? { ...role, limits: limits as LimitAmounts } : role,
        ),
      };
      return undefined;
    };
    renderApp();
    await openSettings('limits');
    const perRecord = await screen.findByTestId('desktop.settings.limits.manager.perRecord');
    fireEvent.change(perRecord, { target: { value: '25.000' } });

    // An emptied amount is not Rp 0: nothing is sent.
    const perDay = byTestId('desktop.settings.limits.manager.perDay') as HTMLInputElement;
    fireEvent.change(perDay, { target: { value: '' } });
    fireEvent.click(byTestId('desktop.settings.limits.save'));
    expect(byTestId('desktop.settings.limits').textContent).toContain('Isi semua batas');
    expect(callsTo('staff.setLimits')).toEqual([]);

    fireEvent.change(perDay, { target: { value: '200.000' } });
    fireEvent.click(byTestId('desktop.settings.limits.save'));
    await screen.findByText(/Tidak ada internet/);

    online = true;
    fireEvent.click(byTestId('desktop.settings.limits.save'));
    await screen.findByTestId('toast');
    expect(callsTo('staff.setLimits').at(-1)).toEqual([
      OWNER.id,
      'r-manager',
      { perRecord: 25_000, perDay: 200_000 },
    ]);

    // A save that fails re-reads, with what another owner set meanwhile: what was typed stays
    // over it.
    online = false;
    fireEvent.change(byTestId('desktop.settings.limits.manager.perRecord'), {
      target: { value: '70.000' },
    });
    directory = {
      ...directory,
      roles: directory.roles.map((role) =>
        role.id === 'r-manager' ? { ...role, limits: { ...role.limits!, perDay: 300_000 } } : role,
      ),
    };
    fireEvent.click(byTestId('desktop.settings.limits.save'));
    await screen.findByText(/Tidak ada internet/);
    await waitFor(() => expect(perDay.value).toContain('300.000'));
    online = true;
    fireEvent.click(byTestId('desktop.settings.limits.save'));
    await waitFor(() =>
      expect(callsTo('staff.setLimits').at(-1)).toEqual([
        OWNER.id,
        'r-manager',
        { perRecord: 70_000, perDay: 300_000 },
      ]),
    );
  });

  it('renames this PC as the owner signed in, and keeps the dialog open while offline', async () => {
    core = new FakeCore(ready({ session: session(signedIn(OWNER, ALL)) }));
    let online = false;
    core.answers['device.rename'] = (_userId, name) => {
      if (!online) return Promise.reject(new StaffAdminError('offline'));
      core.set({ deviceInfo: { ...core.state.deviceInfo!, deviceName: name as string } });
      return undefined;
    };
    renderApp();
    await openSettings('computer');
    fireEvent.click(byTestId('desktop.device.rename'));
    const field = (await screen.findByTestId('desktop.rename.name')) as HTMLInputElement;
    expect(field.value).toBe('PC Kasir');

    // A blank name is not sent.
    fireEvent.change(field, { target: { value: '   ' } });
    fireEvent.click(byTestId('desktop.rename.save'));
    expect(byTestId('desktop.rename').textContent).toContain('Isi nama dulu');
    expect(callsTo('device.rename')).toEqual([]);

    fireEvent.change(field, { target: { value: ' Kasir depan ' } });
    fireEvent.click(byTestId('desktop.rename.save'));
    await screen.findByText(/Tidak ada internet/);
    expect(byTestId('desktop.device.name').textContent).toBe('PC Kasir');

    online = true;
    fireEvent.click(byTestId('desktop.rename.save'));
    await waitFor(() => expect(screen.queryByTestId('desktop.rename')).toBeNull());
    expect(callsTo('device.rename').at(-1)).toEqual([OWNER.id, 'Kasir depan']);
    expect(byTestId('desktop.device.name').textContent).toBe('Kasir depan');
  });

  it("switches this PC's language for anyone signed in and stays on the page", async () => {
    core = new FakeCore(
      ready({ session: session({ ...signedIn(TECH, ALL), canRenameDevice: false }) }),
    );
    core.answers['device.setLocale'] = (_userId, locale) => {
      core.set({ locale: locale as 'en' });
      return undefined;
    };
    renderApp();
    await openSettings('computer');
    const choice = byTestId('desktop.settings.language.choice');
    // Each language in its own name, the PC's one marked.
    const options = within(choice).getAllByRole('radio');
    expect(options.map((option) => option.textContent)).toEqual(['Bahasa Indonesia', 'English']);
    expect(options[0]!.getAttribute('aria-checked')).toBe('true');

    fireEvent.click(within(choice).getByText('English'));
    await waitFor(() => expect(byTestId('desktop.settings').textContent).toContain('Language'));
    expect(callsTo('device.setLocale')).toEqual([[TECH.id, 'en']]);
    // Still on "This computer", with the side menu in English too.
    expect(byTestId('desktop.settings.computer')).toBeTruthy();
    expect(byTestId('desktop.settings.nav').textContent).toContain('This computer');
    expect(
      within(byTestId('desktop.settings.language.choice'))
        .getAllByRole('radio')[1]!
        .getAttribute('aria-checked'),
    ).toBe('true');
  });

  it('keeps the language marked as it was when the PC refused the switch', async () => {
    core = new FakeCore(ready({ session: session(signedIn(OWNER, ALL)) }));
    core.answers['device.setLocale'] = () => Promise.reject(new DomainError('NOT_AUTHENTICATED'));
    renderApp();
    await openSettings('computer');
    fireEvent.click(within(byTestId('desktop.settings.language.choice')).getByText('English'));
    await waitFor(() => expect(callsTo('device.setLocale')).toHaveLength(1));
    await waitFor(() =>
      expect(
        within(byTestId('desktop.settings.language.choice'))
          .getAllByRole('radio')[0]!
          .getAttribute('aria-checked'),
      ).toBe('true'),
    );
    expect(byTestId('desktop.settings').textContent).toContain('Bahasa');
  });

  it('offers no rename to someone who may not register devices', async () => {
    core = new FakeCore(
      ready({ session: session({ ...signedIn(TECH, ALL), canRenameDevice: false }) }),
    );
    renderApp();
    await openSettings('computer');
    expect(byTestId('desktop.device.name').textContent).toBe('PC Kasir');
    expect(screen.queryByTestId('desktop.device.rename')).toBeNull();
  });

  it('edits what a role may do as the main owner, and says when the PC is offline', async () => {
    core = new FakeCore(ready({ session: session(signedIn(OWNER, ALL)) }));
    const cashierPermissions = permissionsFor(new Set(PRESET_ROLE_ABILITIES.cashier));
    const directory: StaffDirectory = {
      ...DIRECTORY,
      roles: DIRECTORY.roles.map((role) =>
        role.id === 'r-cashier' ? { ...role, permissionIds: cashierPermissions } : role,
      ),
    };
    core.answers['staff.list'] = () => directory;
    let online = false;
    core.answers['staff.updateRole'] = () =>
      online ? undefined : Promise.reject(new StaffAdminError('offline'));
    renderApp();
    await openSettings('roles');
    // An owner's role is shown as fixed and opens nothing.
    await screen.findByTestId('desktop.settings.roles.owner.store_owner');
    fireEvent.click(byTestId('desktop.settings.roles.open.r-cashier'));
    const discount = await screen.findByTestId('desktop.roles.ability.repairDiscount');
    fireEvent.click(discount);
    fireEvent.click(byTestId('desktop.roles.save'));
    await screen.findByText(/Tidak ada internet/);

    online = true;
    fireEvent.click(byTestId('desktop.roles.save'));
    await waitFor(() => expect(callsTo('staff.updateRole')).toHaveLength(2));
    const [actor, roleId, change] = callsTo('staff.updateRole').at(-1)!;
    expect([actor, roleId]).toEqual([OWNER.id, 'r-cashier']);
    // Only what was switched; a first discount makes the role limited (Rp 0 until limits are set).
    expect(change).toEqual({ switchOn: ['repairDiscount'], limited: true });
  });

  it('adds a role under a name no role has, starting from the chosen one', async () => {
    core = new FakeCore(ready({ session: session(signedIn(OWNER, ALL)) }));
    core.answers['staff.list'] = () => DIRECTORY;
    core.answers['staff.createRole'] = () => ({ roleId: 'r-made' });
    renderApp();
    await openSettings('roles');
    fireEvent.click(await screen.findByTestId('desktop.settings.roles.add'));
    const name = await screen.findByTestId('desktop.roles.add.name');
    fireEvent.change(name, { target: { value: 'kasir' } });
    fireEvent.click(byTestId('desktop.roles.add.save'));
    await screen.findByText('Nama ini sudah digunakan jabatan lain.');
    expect(callsTo('staff.createRole')).toEqual([]);

    fireEvent.change(name, { target: { value: '  Kasir pagi ' } });
    fireEvent.click(within(byTestId('desktop.roles.add.from')).getByText('Teknisi'));
    fireEvent.click(byTestId('desktop.roles.add.save'));
    await waitFor(() =>
      expect(callsTo('staff.createRole')).toEqual([[OWNER.id, 'Kasir pagi', 'r-tech']]),
    );
  });

  it('does not let a store owner open another owner', async () => {
    core = new FakeCore(
      ready({
        session: session({ ...signedIn(TECH, ALL), tenantAdmin: false }),
      }),
    );
    core.answers['staff.list'] = () => DIRECTORY;
    renderApp();
    await openSettings('staff');
    await screen.findByTestId(`desktop.settings.staff.row.${OWNER.id}`);
    expect(screen.queryByTestId(`desktop.settings.staff.open.${OWNER.id}`)).toBeNull();
    // Nor change what a role may do: that is the main owner's alone.
    expect(screen.queryByTestId('desktop.settings.nav.roles')).toBeNull();
  });
});

describe('the approval PIN on the PC', () => {
  it('asks for it when a decision needs it, and saves once the server opened a session', async () => {
    core = new FakeCore(ready({ session: session(signedIn(OWNER, ALL)) }));
    let tries = 0;
    core.answers['repair.run'] = (_userId, name, input) => {
      if (name !== 'setCancelFees') return core.demo.run(name as never, input as never);
      tries += 1;
      return tries === 1
        ? Promise.reject(
            new RuleRefusal('PERMISSION_DENIED', 'platform.refusal.decisionNeedsPin', undefined),
          )
        : Promise.resolve({ ok: true });
    };
    const opened: string[] = [];
    core.answers['session.openDecision'] = (_userId, pin) => {
      opened.push(pin as string);
      return opened.length === 1 ? 'wrong' : 'opened';
    };
    renderApp();
    await openSettings('fees');
    const before = (await screen.findByTestId('repair.desk.fees.beforeWork')) as HTMLInputElement;
    fireEvent.change(before, { target: { value: '35.000' } });
    fireEvent.click(byTestId('repair.desk.fees.save'));
    await screen.findByTestId('desktop.approvalAsk');
    await typePin('730264');
    await waitFor(() =>
      expect(byTestId('desktop.approvalAsk.message').textContent).toBe(
        'PIN salah. Gunakan PIN persetujuan Anda.',
      ),
    );
    await typePin('730265');
    await screen.findByTestId('toast');
    expect(opened).toEqual(['730264', '730265']);
    expect(tries).toBe(2);
    expect(screen.queryByTestId('desktop.approvalAsk')).toBeNull();
  });

  it('offline, its keys wait and say when to try again', () => {
    const person = { userId: OWNER.id, name: OWNER.name };
    const open = vi.fn(async () => 'opened' as const);
    const port = { open, set: async () => undefined, isSet: () => Promise.reject(new Error()) };
    function Asking({ offline }: { readonly offline: boolean }): React.JSX.Element | null {
      const { ask, prompt } = useDecisionPrompt({
        person,
        port,
        proofKinds: [],
        owners: [],
        offline,
      });
      useEffect(() => void ask(null), [ask]);
      return prompt;
    }
    const { rerender } = render(<Asking offline />);
    expect(byTestId('desktop.approvalAsk.message').textContent).toBe(
      'Tidak ada internet. Masukkan PIN setelah terhubung.',
    );
    const key = (): HTMLButtonElement =>
      byTestId('desktop.approvalAsk.pad.key.1') as HTMLButtonElement;
    expect(key().disabled).toBe(true);
    rerender(<Asking offline={false} />);
    expect(key().disabled).toBe(false);
  });

  it('closed without the PIN, the change stays unsaved and says why', async () => {
    core = new FakeCore(ready({ session: session(signedIn(OWNER, ALL)) }));
    core.answers['repair.run'] = () =>
      Promise.reject(
        new RuleRefusal('PERMISSION_DENIED', 'platform.refusal.decisionNeedsPin', undefined),
      );
    renderApp();
    await openSettings('fees');
    const before = (await screen.findByTestId('repair.desk.fees.beforeWork')) as HTMLInputElement;
    fireEvent.change(before, { target: { value: '35.000' } });
    fireEvent.click(byTestId('repair.desk.fees.save'));
    await screen.findByTestId('desktop.approvalAsk');
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('desktop.approvalAsk')).toBeNull());
    expect(callsTo('session.openDecision')).toEqual([]);
    expect(screen.queryByTestId('toast')).toBeNull();
  });

  it.each([
    ['none set yet', 'create'],
    ['the PIN forgotten', 'forgot'],
  ] as const)('with %s, makes one in the same place and goes on', async (_why, button) => {
    core = new FakeCore(ready({ session: session(signedIn(OWNER, ALL)) }));
    let tries = 0;
    core.answers['repair.run'] = (_userId, name, input) => {
      if (name !== 'setCancelFees') return core.demo.run(name as never, input as never);
      tries += 1;
      return tries === 1
        ? Promise.reject(
            new RuleRefusal('PERMISSION_DENIED', 'platform.refusal.decisionNeedsPin', undefined),
          )
        : Promise.resolve({ ok: true });
    };
    let set = false;
    const unset = button === 'create' ? 'notSet' : 'wrong';
    core.answers['session.openDecision'] = () => (set ? 'opened' : unset);
    core.answers['approvalPin.set'] = () => {
      set = true;
      return Promise.resolve();
    };
    renderApp();
    await openSettings('fees');
    const before = (await screen.findByTestId('repair.desk.fees.beforeWork')) as HTMLInputElement;
    fireEvent.change(before, { target: { value: '35.000' } });
    fireEvent.click(byTestId('repair.desk.fees.save'));
    await screen.findByTestId('desktop.approvalAsk');
    await typePin('730264');
    await waitFor(() => expect(callsTo('session.openDecision')).toHaveLength(1));
    fireEvent.click(await screen.findByTestId(`desktop.approvalAsk.${button}`));
    // The main owner proves it with their account password, then types the new PIN twice.
    fireEvent.change(await screen.findByTestId('desktop.approvalSetup.password'), {
      target: { value: 'rahasia' },
    });
    fireEvent.click(byTestId('desktop.approvalSetup.passwordNext'));
    await screen.findByTestId('desktop.approvalSetup.pad');
    await typePin('418273');
    await typePin('418273');
    fireEvent.click(await screen.findByTestId('desktop.approvalSetup.finish'));
    await screen.findByTestId('toast');
    expect(callsTo('approvalPin.set')).toEqual([
      [OWNER.id, '418273', { kind: 'password', password: 'rahasia' }],
    ]);
    expect(callsTo('session.openDecision').at(-1)).toEqual([OWNER.id, '418273']);
    expect(tries).toBe(2);
  });

  it('offers the current one as a proof only to someone who has one', async () => {
    core = new FakeCore(ready({ session: session(signedIn(OWNER, ALL)) }));
    core.answers['approvalPin.isSet'] = () => Promise.resolve(false);
    renderApp();
    await openSettings();
    fireEvent.click(await screen.findByTestId('desktop.settings.approvalPin'));
    // The main owner has none yet: their account password is the one way, asked at once.
    await screen.findByTestId('desktop.approvalSetup.password');
    expect(screen.queryByTestId('desktop.approvalSetup.proofs')).toBeNull();
    expect(screen.queryByText('PIN persetujuan lama')).toBeNull();
  });

  it('sets or changes it from Akun; a wrong password goes back to it', async () => {
    core = new FakeCore(ready({ session: session(signedIn(OWNER, ALL)) }));
    core.answers['approvalPin.isSet'] = () => Promise.resolve(true);
    let calls = 0;
    core.answers['approvalPin.set'] = () => {
      calls += 1;
      return calls === 1
        ? Promise.reject(new ApprovalPinError('wrongProof'))
        : Promise.resolve(undefined);
    };
    renderApp();
    await openSettings();
    fireEvent.click(await screen.findByTestId('desktop.settings.approvalPin'));
    const proofs = await screen.findByTestId('desktop.approvalSetup.proofs');
    fireEvent.click(within(proofs).getByText('Kata sandi akun'));
    fireEvent.change(await screen.findByTestId('desktop.approvalSetup.password'), {
      target: { value: 'salah' },
    });
    fireEvent.click(byTestId('desktop.approvalSetup.passwordNext'));
    await typePin('418273');
    await typePin('418273');
    await screen.findByText('Kata sandi salah.');
    fireEvent.change(byTestId('desktop.approvalSetup.password'), { target: { value: 'benar' } });
    fireEvent.click(byTestId('desktop.approvalSetup.passwordNext'));
    await typePin('418273');
    await typePin('418273');
    await screen.findByTestId('desktop.approvalSetup.done');
    expect(callsTo('approvalPin.set').map((args) => args[2])).toEqual([
      { kind: 'password', password: 'salah' },
      { kind: 'password', password: 'benar' },
    ]);
  });

  it('keeps the owner whose PIN was refused, and starts clean with another', async () => {
    render(
      <TooltipProvider>
        <ApprovalPinSetupDialog
          person={{ userId: 'u-lina', name: 'Lina Kogoya' }}
          port={{
            open: () => Promise.resolve('failed'),
            set: () => Promise.reject(new ApprovalPinError('wrongProof')),
            isSet: () => Promise.resolve(false),
          }}
          proofKinds={['owner']}
          owners={[
            { userId: 'u-andi', name: 'Andi' },
            { userId: 'u-yosua', name: 'Yosua' },
          ]}
          onClose={() => undefined}
        />
      </TooltipProvider>,
    );
    fireEvent.click(within(byTestId('desktop.approvalSetup.owners')).getByText('Yosua'));
    await typePin('111999');
    await typePin('418273');
    await typePin('418273');
    const wrong = 'PIN persetujuan pemilik ini salah atau belum diatur.';
    await screen.findByText(wrong);
    expect(byTestId('desktop.approvalSetup').textContent).toContain('Yosua');

    fireEvent.click(byTestId('desktop.approvalSetup.otherOwner'));
    fireEvent.click(within(byTestId('desktop.approvalSetup.owners')).getByText('Andi'));
    expect(screen.queryByText(wrong)).toBeNull();
  });

  it('is not offered to someone who makes no decisions', async () => {
    core = new FakeCore(
      ready({ session: session({ ...signedIn(TECH, CASHIER_GRANTS), makesDecisions: false }) }),
    );
    renderApp();
    await openSettings();
    await screen.findByTestId('desktop.settings.account');
    expect(screen.queryByTestId('desktop.settings.approvalPin')).toBeNull();
  });
});

// The main owner: the only one who may change the business's search words.
const WORDS = [...ALL, PLATFORM_PERMISSION.manageSearchWords];

describe('repair settings on the PC', () => {
  it('points out a group to fix by the save, then saves the search words once fixed', async () => {
    core = new FakeCore(ready({ session: session(signedIn(OWNER, WORDS)) }));
    renderApp();
    await openSettings('searchWords');
    fireEvent.click(await screen.findByTestId('desktop.settings.searchWords.add'));
    const field = document.activeElement as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: 'lcd' } });
    fireEvent.click(byTestId('desktop.settings.searchWords.save'));
    expect(byTestId('desktop.settings.searchWords.toFix').textContent).toBe(
      '1 kelompok perlu diperbaiki.',
    );
    expect(callsTo('searchWords.run')).toEqual([]);

    fireEvent.change(field, { target: { value: 'lcd, layar' } });
    expect(screen.queryByTestId('desktop.settings.searchWords.toFix')).toBeNull();
    fireEvent.keyDown(window, { key: 's', ctrlKey: true });
    await screen.findByTestId('toast');
    const run = callsTo('searchWords.run').find((args) => args[1] === 'changeSearchWords');
    expect(run?.[2]).toEqual({ groups: [['lcd', 'layar']] });
  });

  it('ends a search word with a comma on Enter, so two words never run into one', async () => {
    core = new FakeCore(ready({ session: session(signedIn(OWNER, WORDS)) }));
    renderApp();
    await openSettings('searchWords');
    fireEvent.click(await screen.findByTestId('desktop.settings.searchWords.add'));
    const field = document.activeElement as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: 'aki' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(field.value).toBe('aki, ');
    // Once is enough.
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(field.value).toBe('aki, ');
  });

  it('refuses a phone line on the slip with no number in it, and takes a number', async () => {
    core = new FakeCore(ready({ session: session(signedIn(OWNER, ALL)) }));
    renderApp();
    await openSettings('slip');
    const phone = await screen.findByTestId('repair.desk.slip.phone');
    fireEvent.change(phone, { target: { value: 'abc' } });
    phone.blur();
    fireEvent.click(byTestId('repair.desk.slip.save'));
    // It may be out of sight above the button: the cursor goes to it.
    await waitFor(() => expect(document.activeElement).toBe(phone));
    await screen.findByText('Nomor HP salah. Cek lagi angkanya.');
    const saves = () => callsTo('repair.run').filter((args) => args[1] === 'setPrintSettings');
    expect(saves()).toEqual([]);
    fireEvent.change(phone, { target: { value: 'WA 0812-3456-7890 / (0981) 21234' } });
    fireEvent.click(byTestId('repair.desk.slip.save'));
    await waitFor(() => expect(saves()).toHaveLength(1));
  });

  it('says how many groups a tried word shows of all of them', async () => {
    core = new FakeCore(ready({ session: session(signedIn(OWNER, WORDS)) }));
    renderApp();
    await openSettings('searchWords');
    const add = await screen.findByTestId('desktop.settings.searchWords.add');
    fireEvent.click(add);
    fireEvent.change(document.activeElement!, { target: { value: 'aki, batre' } });
    fireEvent.click(add);
    fireEvent.change(document.activeElement!, { target: { value: 'konektor, cas' } });
    const total = byTestId('desktop.settings.searchWords.rows').querySelectorAll('li').length;
    expect(total).toBeGreaterThanOrEqual(2);
    expect(byTestId('desktop.settings.searchWords.count').textContent).toBe(`${total} kelompok`);
    fireEvent.change(byTestId('desktop.settings.searchWords.try'), {
      target: { value: 'konektor' },
    });
    expect(byTestId('desktop.settings.searchWords.count').textContent).toBe(
      `1 dari ${total} kelompok`,
    );
  });

  it('saves the cancellation fees through the command', async () => {
    core = new FakeCore(ready({ session: session(signedIn(OWNER, ALL)) }));
    renderApp();
    await openSettings('fees');
    const before = (await screen.findByTestId('repair.desk.fees.beforeWork')) as HTMLInputElement;
    expect((byTestId('repair.desk.fees.save') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(before, { target: { value: '35.000' } });
    fireEvent.click(byTestId('repair.desk.fees.save'));
    await screen.findByTestId('toast');
    const run = callsTo('repair.run').find((args) => args[1] === 'setCancelFees');
    expect(run?.[0]).toBe(OWNER.id);
    expect((run?.[2] as { beforeWork: number }).beforeWork).toBe(35_000);
  });

  it('saves after how many days an uncollected phone is flagged, within the allowed range', async () => {
    core = new FakeCore(ready({ session: session(signedIn(OWNER, ALL)) }));
    renderApp();
    await openSettings('uncollected');
    const days = (await screen.findByTestId('repair.desk.uncollected.days')) as HTMLInputElement;
    expect(days.value).toBe('30');
    fireEvent.change(days, { target: { value: '400' } });
    fireEvent.click(byTestId('repair.desk.uncollected.save'));
    expect(screen.getByTestId('repair.desk.uncollected').textContent).toContain('1 sampai 365');
    expect(callsTo('repair.run').some((args) => args[1] === 'setUncollectedDays')).toBe(false);

    fireEvent.change(days, { target: { value: '45' } });
    fireEvent.click(byTestId('repair.desk.uncollected.save'));
    await screen.findByTestId('toast');
    const run = callsTo('repair.run').find((args) => args[1] === 'setUncollectedDays');
    expect(run?.[2]).toEqual({ days: 45 });
  });

  it('renames, hides and adds intake items, then saves the list once', async () => {
    core = new FakeCore(ready({ session: session(signedIn(OWNER, ALL)) }));
    renderApp();
    await openSettings('options.accessories');
    const rows = await screen.findByTestId('repair.desk.options.accessories.rows');
    const names = within(rows).getAllByRole('textbox') as HTMLInputElement[];
    fireEvent.change(names[0]!, { target: { value: 'Casing HP' } });
    fireEvent.click(within(rows).getAllByRole('switch')[1]!);
    fireEvent.click(byTestId('repair.desk.options.accessories.add'));
    const added = within(rows).getAllByRole('textbox').at(-1) as HTMLInputElement;
    expect(document.activeElement).toBe(added);

    // An empty new row is pointed out, not saved.
    fireEvent.click(byTestId('repair.desk.options.accessories.save'));
    await screen.findByText('Isi nama dulu.');
    expect(callsTo('repair.run')).toEqual([]);

    fireEvent.change(added, { target: { value: 'Tali gantungan' } });
    fireEvent.keyDown(window, { key: 's', ctrlKey: true });
    await screen.findByTestId('toast');
    const commands = callsTo('repair.run').map((args) => args[1]);
    expect(commands).toEqual(['changeIntakeOptions', 'hideIntakeOptions']);
    const change = callsTo('repair.run')[0]![2] as { items: { label: string | null }[] };
    expect(change.items[0]!.label).toBe('Casing HP');
    expect(change.items.at(-1)!.label).toBe('Tali gantungan');
  });

  it('sets each repair type’s warranty and whether it needs the ownership video', async () => {
    core = new FakeCore(ready({ session: session(signedIn(OWNER, ALL)) }));
    renderApp();
    await openSettings('options.repairTypes');
    const rows = await screen.findByTestId('repair.desk.options.repairTypes.rows');
    const [first] = within(rows).getAllByTestId(/\.warranty$/) as HTMLInputElement[];
    expect(first!.value).toBe('7');
    // Days only: anything else typed is dropped as it is typed.
    fireEvent.change(first!, { target: { value: '9x0' } });
    expect(first!.value).toBe('90');
    const [video] = within(rows).getAllByTestId(/\.needsVideo$/);
    fireEvent.click(video!);
    fireEvent.click(byTestId('repair.desk.options.repairTypes.save'));
    await screen.findByTestId('toast');
    const change = callsTo('repair.run').find((args) => args[1] === 'changeIntakeOptions')![2] as {
      items: { warrantyDays: number; needsVideo: boolean }[];
    };
    expect(change.items[0]).toMatchObject({ warrantyDays: 90, needsVideo: true });
  });

  it("follows another device's slip change, keeping what was typed here", async () => {
    core = new FakeCore(ready({ session: session(signedIn(OWNER, ALL)) }));
    renderApp();
    await openSettings('slip');
    fireEvent.change(await screen.findByTestId('repair.desk.slip.phone'), {
      target: { value: '0811 4800 123' },
    });
    const before = (await core.demo.query('printSettings', {})).rows[0]!;
    await core.demo.run('setPrintSettings', {
      name: before.name ?? '',
      address: 'Jl. Ahmad Yani 12, Sorong',
      phone: before.phone,
      logoOnDotMatrix: before.logoOnDotMatrix,
      intakeTerms: before.intakeTerms,
      handoverTerms: before.handoverTerms,
      receiptNote: before.receiptNote,
    });
    core.emit('repair.changed');
    await waitFor(() =>
      expect((byTestId('repair.desk.slip.address') as HTMLTextAreaElement).value).toBe(
        'Jl. Ahmad Yani 12, Sorong',
      ),
    );
    expect((byTestId('repair.desk.slip.phone') as HTMLInputElement).value).toBe('0811 4800 123');

    fireEvent.click(byTestId('repair.desk.slip.save'));
    await screen.findByTestId('toast');
    const saved = callsTo('repair.run').find((args) => args[1] === 'setPrintSettings');
    expect(saved?.[2]).toMatchObject({
      address: 'Jl. Ahmad Yani 12, Sorong',
      phone: '0811 4800 123',
    });
  });

  it('opens from the person menu, as on the phone', async () => {
    core = new FakeCore(ready({ session: session(signedIn(TECH, [])) }));
    renderApp();
    fireEvent.pointerDown(await screen.findByTestId('desktop.person'), {
      button: 0,
      pointerType: 'mouse',
    });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Pengaturan' }));
    await screen.findByTestId('desktop.settings.account');
  });

  it('asks before switching person with unsaved changes, and not on a second Settings click', async () => {
    core = new FakeCore(ready({ session: session(signedIn(OWNER, ALL)) }));
    renderApp();
    await openSettings('fees');
    fireEvent.change(await screen.findByTestId('repair.desk.fees.beforeWork'), {
      target: { value: '35.000' },
    });
    // Settings again, while on Settings, is not leaving: no question, and the edit stays guarded.
    fireEvent.click(byTestId('nav.settings'));
    expect(screen.queryByTestId('desktop.settings.discard')).toBeNull();

    fireEvent.pointerDown(byTestId('desktop.person'), { button: 0, pointerType: 'mouse' });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Ganti karyawan' }));
    await screen.findByTestId('desktop.settings.discard');
    fireEvent.click(byTestId('desktop.settings.discard.cancel'));
    expect((byTestId('repair.desk.fees.beforeWork') as HTMLInputElement).value).toBe('35.000');
  });

  it('asks before leaving a page with unsaved changes', async () => {
    core = new FakeCore(ready({ session: session(signedIn(OWNER, ALL)) }));
    renderApp();
    await openSettings('slip');
    fireEvent.change(await screen.findByTestId('repair.desk.slip.address'), {
      target: { value: 'Jl. Ahmad Yani 12, Sorong' },
    });
    fireEvent.click(byTestId('desktop.settings.nav.fees'));
    await screen.findByTestId('desktop.settings.discard');
    fireEvent.click(byTestId('desktop.settings.discard.cancel'));
    expect((byTestId('repair.desk.slip.address') as HTMLTextAreaElement).value).toBe(
      'Jl. Ahmad Yani 12, Sorong',
    );

    // Leaving Settings for the board asks too.
    fireEvent.click(byTestId('nav.repair'));
    fireEvent.click(await screen.findByTestId('desktop.settings.discard.confirm'));
    await onBoard();
  });
});
