// The window over the offline core: which screen shows for each state the core reports, and what
// the window asks the core for. The core here is a stand-in that answers repair calls from the
// seeded demo and records everything else, so the gate and the calls are tested without a process.
import type { SyncStatusInput } from '@bolusi/device/models/sync-status/model';
import { DomainError } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';
import { INVENTORY_PERMISSIONS } from '@bolusi/modules/inventory';
import { registerInventoryCatalog } from '@bolusi/modules/inventory/desktop';
import enInventoryCatalog from '@bolusi/modules/inventory/i18n/en.json';
import idInventoryCatalog from '@bolusi/modules/inventory/i18n/id.json';
import { PURCHASING_PERMISSIONS } from '@bolusi/modules/purchasing';
import { registerPurchasingCatalog } from '@bolusi/modules/purchasing/desktop';
import enPurchasingCatalog from '@bolusi/modules/purchasing/i18n/en.json';
import idPurchasingCatalog from '@bolusi/modules/purchasing/i18n/id.json';
import enRepairCatalog from '@bolusi/modules/repair/i18n/en.json';
import idRepairCatalog from '@bolusi/modules/repair/i18n/id.json';
import { REPAIR_PERMISSION, emptyIntakeDraft } from '@bolusi/modules/repair';
import { registerRepairCatalog } from '@bolusi/modules/repair/desktop';
import { type PriceCategoryRow, SALES_PERMISSIONS } from '@bolusi/modules/sales';
import { registerSalesCatalog } from '@bolusi/modules/sales/desktop';
import enSalesCatalog from '@bolusi/modules/sales/i18n/en.json';
import idSalesCatalog from '@bolusi/modules/sales/i18n/id.json';
import enMoneyCatalog from '@bolusi/modules/money/i18n/en.json';
import idMoneyCatalog from '@bolusi/modules/money/i18n/id.json';
import { registerMoneyCatalog } from '@bolusi/modules/money/desktop';
import { TooltipProvider } from '@bolusi/ui-web';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { CoreView } from '../src/renderer/use-core.js';

import { ALL, FakeCore, OWNER, ready, session, signedIn, TECH } from './fake-core.js';
import { navButton, onBoard, openPlace } from './desk.js';

let core: FakeCore;

vi.mock('../src/renderer/use-core.js', async () => {
  const { useSyncExternalStore } = await import('react');
  return {
    useCore: (): CoreView => {
      const state = useSyncExternalStore(
        (listener) => core.subscribe(listener),
        () => core.state,
      );
      return { mode: 'live', client: core.client, state };
    },
  };
});

const { App } = await import('../src/renderer/App.js');

function renderApp(): void {
  render(
    <TooltipProvider>
      <App />
    </TooltipProvider>,
  );
}

beforeEach(() => {
  window.localStorage.clear();
  initI18n({ locale: 'id' });
  registerRepairCatalog({ id: idRepairCatalog, en: enRepairCatalog });
});
afterEach(cleanup);

describe('the PC over the offline core', () => {
  it('says the data is opening, then that it could not be opened', () => {
    core = new FakeCore({ ...ready(), phase: 'booting', session: null });
    renderApp();
    expect(screen.getByTestId('boot')).toBeTruthy();
    core.set({ phase: 'failed', bootError: 'SQLITE_CORRUPT' });
    expect(screen.getByTestId('boot.failed').textContent).toContain('gagal dibuka');
    // The reason is for support, not for the counter.
    expect(screen.getByTestId('boot.failed').textContent).not.toContain('SQLITE');
  });

  it('practises without a word to the core, and comes back to the real work', async () => {
    core = new FakeCore(
      ready({ session: session(signedIn(TECH, [REPAIR_PERMISSION.read, REPAIR_PERMISSION.work])) }),
    );
    renderApp();
    fireEvent.click(await screen.findByTestId('repair.desk.start.practice'));
    fireEvent.click(await screen.findByTestId('repair.desk.lessons.try'));
    await screen.findByTestId('repair.desk.practice');
    // Whatever the real pages were still asking for is asked.
    await screen.findByTestId('repair.desk.start.take');
    const asked = core.calls.length;
    fireEvent.click(screen.getByTestId('repair.desk.start.take'));
    await screen.findByTestId('repair.desk.ticket');
    expect(core.calls.slice(asked)).toEqual([]);
    fireEvent.click(screen.getByTestId('repair.desk.practice.leave'));
    await screen.findByTestId('repair.desk.lessons');
    fireEvent.click(screen.getByTestId('repair.desk.practice.leave'));
    await waitFor(() => expect(screen.queryByTestId('repair.desk.practice')).toBeNull());
    await screen.findByTestId('repair.desk.start');
  });

  it('opens where the person starts once their rights are read, not on the page of someone with none', async () => {
    core = new FakeCore(
      ready({
        session: session({ ...signedIn(OWNER, []), rightsRead: false, canSeeOverview: true }),
      }),
    );
    renderApp();
    expect(screen.getByTestId('boot')).toBeTruthy();
    core.set({ session: session({ ...signedIn(OWNER, ALL), canSeeOverview: true }) });
    expect(await screen.findByTestId('repair.desk.attention')).toBeTruthy();

    // The core reading them again (its photo client starting) leaves the screen where it is.
    core.set({
      session: session({ ...signedIn(OWNER, []), rightsRead: false, canSeeOverview: true }),
    });
    expect(screen.queryByTestId('boot')).toBeNull();
    expect(screen.getByTestId('desktop.shell')).toBeTruthy();
  });

  it('registers an unregistered PC, keeping the owner sign-in in the core', async () => {
    core = new FakeCore(ready({ device: 'unenrolled', session: null, deviceInfo: null }));
    core.answers['enrollment.login'] = () => ({
      tenantId: 't-1',
      tenantName: 'Bolusi',
      user: { id: 'u-owner', name: 'Andi Pratama' },
      stores: [{ id: 'st-1', name: 'Toko Sorong Kota' }],
      controlSession: '',
    });
    renderApp();
    fireEvent.change(screen.getByTestId('enrol.identifier'), { target: { value: 'andi' } });
    fireEvent.change(screen.getByTestId('enrol.password'), { target: { value: 'rahasia-toko' } });
    fireEvent.click(screen.getByTestId('enrol.submit'));
    await screen.findByTestId('enrol.confirm');
    const enrolCalls = () => core.calls.filter((call) => call.method !== 'enrollment.heldPhone');
    expect(enrolCalls()[0]).toEqual({
      method: 'enrollment.login',
      args: [{ loginIdentifier: 'andi', password: 'rahasia-toko' }],
    });
    fireEvent.change(screen.getByTestId('enrol.deviceName'), { target: { value: 'PC Kasir' } });
    fireEvent.click(screen.getByTestId('enrol.bind'));
    await screen.findByTestId('enrol.done');
    expect(enrolCalls()[1]).toEqual({
      method: 'enrollment.enroll',
      args: [{ storeId: 'st-1', deviceName: 'PC Kasir' }],
    });
    fireEvent.click(screen.getByTestId('enrol.finish'));
    expect(core.methods()).toContain('enrollment.finish');
  });

  it('re-registers a PC into its own store and shows whose unsent changes it carries over', async () => {
    core = new FakeCore(ready({ device: 'revoked', session: null }));
    core.answers['enrollment.heldPhone'] = () => ({
      storeId: 'st-2',
      storeName: 'Toko Sorong Kota',
      replacesDeviceId: null,
      unsynced: [
        { userId: 'u-siti', name: 'Siti Rahayu', count: 3, types: ['repair.ticket_opened'] },
        { userId: 'u-gone', name: null, count: 1, types: ['repair.work_started'] },
      ],
      pendingMedia: 0,
    });
    core.answers['enrollment.login'] = () => ({
      tenantId: 't-1',
      tenantName: 'Bolusi',
      user: { id: 'u-owner', name: 'Andi Pratama' },
      stores: [
        { id: 'st-1', name: 'Toko Jayapura' },
        { id: 'st-2', name: 'Toko Sorong Kota' },
      ],
      controlSession: '',
    });
    renderApp();
    await waitFor(() => expect(core.methods()).toContain('enrollment.heldPhone'));
    fireEvent.change(screen.getByTestId('enrol.identifier'), { target: { value: 'andi' } });
    fireEvent.change(screen.getByTestId('enrol.password'), { target: { value: 'rahasia-toko' } });
    fireEvent.click(screen.getByTestId('enrol.submit'));
    await screen.findByTestId('enrol.confirm');
    // Its records belong to its own store, so that is the only one offered.
    expect(screen.getByTestId('enrol.store').textContent).toContain('Toko Sorong Kota');
    expect(screen.queryByTestId('enrol.stores')).toBeNull();
    expect(screen.getByTestId('enrol.unsynced.u-siti').textContent).toContain('3 perubahan');
    expect(screen.getByTestId('enrol.unsynced.u-gone').textContent).toContain('Karyawan lama');
  });

  it('lets someone who moved stores clear their browser instead of blaming the internet', async () => {
    core = new FakeCore(ready({ platform: 'web', device: 'revoked', session: null }));
    core.answers['enrollment.heldPhone'] = () => ({
      storeId: 'st-1',
      storeName: 'Toko Utama',
      replacesDeviceId: null,
      unsynced: [{ userId: 'u-rina', name: 'Rina', count: 2, types: ['repair.ticket_opened'] }],
      pendingMedia: 3,
    });
    core.answers['enrollment.login'] = () => ({
      tenantId: 't-1',
      tenantName: 'Bolusi',
      user: { id: 'u-rina', name: 'Rina' },
      stores: [],
      requestStores: [{ id: 'st-2', name: 'Toko Kedua' }],
      controlSession: '',
    });
    core.answers['enrollment.leave'] = () => 'signedOut';
    renderApp();
    await waitFor(() => expect(core.methods()).toContain('enrollment.heldPhone'));
    fireEvent.change(screen.getByTestId('enrol.identifier'), { target: { value: 'rina' } });
    fireEvent.change(screen.getByTestId('enrol.password'), { target: { value: 'rahasia-toko' } });
    fireEvent.click(screen.getByTestId('enrol.submit'));
    fireEvent.click(await screen.findByTestId('enrol.leave'));
    expect(screen.getByTestId('enrol.credentials').textContent).toContain('data toko lain');
    expect(core.methods()).not.toContain('enrollment.request');
    // What the erase would lose is said first: changes and photos.
    expect(screen.getByTestId('web.signOut').textContent).toMatch(/\b5\s/);
    fireEvent.click(screen.getByTestId('web.signOut.confirm'));
    await waitFor(() => expect(core.methods()).toContain('enrollment.leave'));
  });

  it('shows a blocked PC the registration again, whatever session was open', () => {
    core = new FakeCore(ready({ device: 'revoked', session: session(signedIn(OWNER, ALL)) }));
    renderApp();
    expect(screen.getByTestId('enrol.credentials').textContent).toContain('diblokir');
    expect(screen.queryByTestId('desktop.shell')).toBeNull();
  });

  it('offers to register a PC the server forgot again, from the sync panel', async () => {
    const forgotten: SyncStatusInput = {
      state: {
        cursor: 12,
        devicesDirectoryVersion: 1,
        lastSuccessfulSyncAt: 0,
        lastPushAt: 0,
        lastPullAt: 0,
        lastServerTime: 0,
        lastServerTimeReceivedAt: 0,
        pushHalted: false,
        syncDisabled: true,
        syncDisabledReason: 'device_unrecognised',
        lastSyncError: null,
        backoffUntil: null,
        tokenRejectedSince: 0,
        tokenRejectedCount: 3,
        readSet: null,
        backfill: null,
        resendRefusedAfter: null,
      },
      loopState: 'idle',
      pendingOperationCount: 4,
      pendingMediaCount: 0,
      rejected: [],
      colleagueRefusals: [],
      quarantined: [],
      media: [],
      isOffline: false,
      manualSyncBusy: false,
      manualSyncError: null,
      firstSync: null,
      now: 60_000,
    };
    // Work goes on while the PC is forgotten: the counter stays open.
    core = new FakeCore(
      ready({ device: 'unrecognised', session: session(signedIn(OWNER, ALL)), sync: forgotten }),
    );
    renderApp();
    await screen.findByTestId('desktop.shell');
    fireEvent.click(screen.getByTestId('desktop.sync'));
    // Sending cannot help, so registering again is the one action offered.
    expect(screen.queryByTestId('desktop.sync.now')).toBeNull();
    expect(screen.getByTestId('desktop.sync.dialog').textContent).toContain(
      'Bolusi tidak lagi mengenali komputer ini',
    );
    fireEvent.click(screen.getByTestId('desktop.sync.reenrol'));
    expect(await screen.findByTestId('enrol.credentials')).toBeTruthy();
    expect(screen.queryByTestId('desktop.shell')).toBeNull();
  });

  it('registers again from the lock once nobody is left to sign in, never over an ordinary one', async () => {
    core = new FakeCore(ready({ session: session(signedIn(OWNER, ALL)) }));
    renderApp();
    await screen.findByTestId('desktop.shell');
    core.session({ active: null, users: [], locked: true, lockReason: 'removed', permissions: [] });
    fireEvent.click(await screen.findByTestId('switcher.reenrol'));
    expect(await screen.findByTestId('enrol.credentials')).toBeTruthy();
    // Someone may sign in here again: the lock is theirs to open.
    core.session({ users: [OWNER] });
    await screen.findByTestId('switcher.people');
    expect(screen.queryByTestId('enrol.credentials')).toBeNull();
  });

  it('reads the people list again when it could not be read', async () => {
    core = new FakeCore(ready({ session: session({ users: null, usersError: 'UNEXPECTED' }) }));
    renderApp();
    const retry = await screen.findByTestId('switcher.retry');
    const reads = (): number =>
      core.methods().filter((method) => method === 'session.refresh').length;
    const before = reads();
    fireEvent.click(retry);
    expect(reads()).toBe(before + 1);
  });

  it('says why "Masuk" waits while the password is too short', async () => {
    core = new FakeCore(ready({ device: 'unenrolled', session: null }));
    renderApp();
    fireEvent.change(await screen.findByTestId('enrol.identifier'), { target: { value: 'toko' } });
    expect(screen.queryByTestId('enrol.hint')).toBeNull();
    fireEvent.change(screen.getByTestId('enrol.password'), { target: { value: 'rahasia' } });
    expect(screen.getByTestId('enrol.hint').textContent).toBe('Kata sandi minimal 10 karakter.');
  });

  it('says another store needs internet only until the line is back', async () => {
    const sync = (isOffline: boolean): SyncStatusInput => ({
      state: {
        cursor: 1,
        devicesDirectoryVersion: 1,
        lastSuccessfulSyncAt: 0,
        lastPushAt: 0,
        lastPullAt: 0,
        lastServerTime: 0,
        lastServerTimeReceivedAt: 0,
        pushHalted: false,
        syncDisabled: false,
        syncDisabledReason: null,
        lastSyncError: null,
        backoffUntil: null,
        tokenRejectedSince: null,
        tokenRejectedCount: 0,
        readSet: null,
        backfill: null,
        resendRefusedAfter: null,
      },
      loopState: 'idle',
      pendingOperationCount: 0,
      pendingMediaCount: 0,
      rejected: [],
      colleagueRefusals: [],
      quarantined: [],
      media: [],
      isOffline,
      manualSyncBusy: false,
      manualSyncError: null,
      firstSync: null,
      now: 60_000,
    });
    const stores = {
      home: { id: 's-1', name: 'Toko Sorong Kota' },
      visiting: null,
      others: [{ id: 's-2', name: 'Toko Aimas' }],
    };
    core = new FakeCore(
      ready({ session: session({ ...signedIn(OWNER, ALL), stores }), sync: sync(true) }),
    );
    core.answers['stores.visit'] = () => 'offline';
    renderApp();
    fireEvent.pointerDown(await screen.findByTestId('desktop.stores'), {
      button: 0,
      pointerType: 'mouse',
    });
    fireEvent.click(await screen.findByRole('menuitem', { name: /Toko Aimas/ }));
    expect((await screen.findByTestId('desktop.stores.banner')).textContent).toContain(
      'Tidak ada internet',
    );
    core.set({ sync: sync(false) });
    await waitFor(() => expect(screen.queryByTestId('desktop.stores.banner')).toBeNull());
  });

  it('says how many of a servisan’s changes were refused, and opens the sync panel from there', async () => {
    const refused = (opId: string) => ({
      opId,
      type: 'repair.work_started',
      at: 0,
      rejectionCode: 'RULE_VIOLATED',
      rejectionReason: 'repair.refusal.cancelled',
      subject: 'Servisan K7Q-0012',
    });
    core = new FakeCore(
      ready({
        session: session(signedIn(OWNER, ALL)),
        sync: {
          state: {
            cursor: 12,
            devicesDirectoryVersion: 1,
            lastSuccessfulSyncAt: 0,
            lastPushAt: 0,
            lastPullAt: 0,
            lastServerTime: 0,
            lastServerTimeReceivedAt: 0,
            pushHalted: false,
            syncDisabled: false,
            syncDisabledReason: null,
            lastSyncError: null,
            backoffUntil: null,
            tokenRejectedSince: null,
            tokenRejectedCount: 0,
            readSet: null,
            backfill: null,
            resendRefusedAfter: null,
          },
          loopState: 'idle',
          pendingOperationCount: 0,
          pendingMediaCount: 0,
          rejected: [refused('op-1'), refused('op-2')],
          colleagueRefusals: [],
          quarantined: [],
          media: [],
          isOffline: false,
          manualSyncBusy: false,
          manualSyncError: null,
          firstSync: null,
          now: 60_000,
        },
      }),
    );
    core.answers['repair.ticketSyncStatuses'] = () => ({ 't-1': ['rejected', 'rejected'] });
    renderApp();
    // Perlu dicek counts them first, for the owner signed in.
    const refusedLink = await screen.findByTestId('repair.desk.attention.all.row.refused');
    expect(refusedLink.textContent?.replaceAll('\u00a0', ' ')).toBe(
      'Menunggu Anda 1Catatan AndaPerubahan Anda ditolak2 perubahan',
    );
    await onBoard();
    fireEvent.click(await screen.findByText('Yohanis Wenda'));
    await screen.findByText('2 perubahan ditolak.');
    fireEvent.click(screen.getByRole('button', { name: 'Periksa status sinkronisasi' }));
    const panel = await screen.findByTestId('desktop.sync.dialog');
    expect(panel.textContent).toContain('Ditolak (2)');
  });

  it('lists a former staff member’s changes in Perlu dicek and takes them in for the owner', async () => {
    core = new FakeCore(ready({ session: session(signedIn(OWNER, ALL)) }));
    const group = {
      deviceId: '00000000-0000-4000-8000-0000000000d1',
      deviceName: 'HP Kasir Depan',
      userId: '00000000-0000-4000-8000-0000000000a1',
      userName: 'Selfina Ayomi',
      storeId: '00000000-0000-4000-8000-0000000000c1',
      leftAt: Date.now() - 3_600_000,
      changes: [
        {
          id: '00000000-0000-4000-8000-000000000001',
          type: 'repair.ticket_opened',
          entityType: 'repair_ticket',
          entityId: '00000000-0000-4000-8000-000000000001',
          at: Date.now() - 7_200_000,
        },
      ],
    };
    // It reaches the server while the owner's Perlu dicek is open.
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    let waiting: (typeof group)[] = [];
    core.answers['heldWork.list'] = () => waiting;
    core.answers['heldWork.decide'] = () => {
      waiting = [];
      return { accepted: 1, declined: 0, refused: [] };
    };
    renderApp();
    await waitFor(() => expect(core.methods()).toContain('heldWork.list'));
    expect(screen.queryByTestId(/\.row\.heldWork\./)).toBeNull();
    waiting = [group];
    act(() => vi.advanceTimersByTime(60_000));
    vi.useRealTimers();
    const row = await screen.findByTestId(/^repair\.desk\.attention\.all\.row\.heldWork\./);
    expect(row.textContent).toContain('Selfina Ayomi');
    expect(row.textContent).toContain('1\u00A0servisan');
    fireEvent.click(row);
    const open = await screen.findByTestId('repair.desk.attention.heldWork.open');
    expect(open.textContent).toContain('Servisan diterima');
    fireEvent.click(within(open).getByRole('button', { name: 'Terima' }));
    await waitFor(() => expect(screen.queryByTestId(/\.row\.heldWork\./)).toBeNull());
    // The owner signed in answers for that person's changes from that device only.
    expect(
      core.calls.filter((call) => call.method === 'heldWork.decide').map((c) => c.args),
    ).toEqual([
      [
        OWNER.id,
        { deviceId: group.deviceId, userId: group.userId, storeId: group.storeId },
        'accept',
      ],
    ]);
  });

  it('tells the owner in Perlu dicek that a browser waits, and opens Perangkat on it', async () => {
    core = new FakeCore(ready({ session: session(signedIn(OWNER, ALL)) }));
    core.answers['devices.list'] = () => ({
      waiting: [
        { id: 'r-1', name: 'Chrome di Windows', detail: 'Diminta oleh Rina', userName: 'Rina' },
      ],
      active: [],
      elsewhere: [],
      blocked: [],
    });
    renderApp();
    const link = await screen.findByTestId(/^repair\.desk\.attention\.all\.row\.browser\./);
    expect(link.textContent).toContain('Chrome di Windows');
    expect(screen.queryByTestId('repair.desk.attention.empty')).toBeNull();
    fireEvent.click(link);
    expect(await screen.findByTestId('desktop.settings.devices')).toBeTruthy();
  });

  it('says nothing of browsers to someone who may not decide them', async () => {
    core = new FakeCore(
      ready({ session: session({ ...signedIn(OWNER, ALL), canBlockDevices: false }) }),
    );
    core.answers['devices.list'] = () => ({ waiting: [], active: [], elsewhere: [], blocked: [] });
    renderApp();
    await screen.findByTestId('repair.desk.attention');
    expect(core.methods()).not.toContain('devices.list');
    expect(screen.queryByTestId(/\.row\.browser\./)).toBeNull();
  });

  it('signs a person in with their PIN and offers the owner a new intake', async () => {
    core = new FakeCore(ready());
    core.answers['session.submitPin'] = (userId) => {
      core.session(signedIn(OWNER, ALL));
      return { kind: 'opened', session: { sessionId: 's', userId } };
    };
    renderApp();
    await waitFor(() => expect(core.methods()).toContain('session.refresh'));
    fireEvent.click(screen.getByText('Andi Pratama'));
    for (const key of '314159') fireEvent.keyDown(window, { key });
    await screen.findByTestId('desktop.shell');
    expect(core.calls.find((call) => call.method === 'session.submitPin')?.args).toEqual([
      'u-owner',
      '314159',
    ]);
    // The runtime takes the person's grants from the core (this was once lost, hiding the button).
    await onBoard();
    await screen.findByTestId('repair.desk.board.newIntake');
    // Every repair call names who it is for; the core refuses it for anyone else.
    const query = core.calls.find((call) => call.method === 'repair.query');
    expect(query?.args[0]).toBe('u-owner');
  });

  it('takes the store’s payment methods from the core, for the person signed in', async () => {
    core = new FakeCore(ready());
    core.answers['session.submitPin'] = (userId) => {
      core.session(signedIn(OWNER, ALL));
      return { kind: 'opened', session: { sessionId: 's', userId } };
    };
    renderApp();
    await waitFor(() => expect(core.methods()).toContain('session.refresh'));
    fireEvent.click(screen.getByText('Andi Pratama'));
    for (const key of '314159') fireEvent.keyDown(window, { key });
    await onBoard();
    fireEvent.click(await screen.findByTestId('repair.desk.board.newIntake'));
    await screen.findByTestId('repair.desk.intake');
    await waitFor(() =>
      expect(
        core.calls.filter((call) => call.method === 'money.query').map((call) => call.args),
      ).toContainEqual(['u-owner', 'paymentAccounts', {}]),
    );
  });

  it('hides a new intake from a technician without the grant', async () => {
    core = new FakeCore(
      ready({ session: session(signedIn(TECH, [REPAIR_PERMISSION.read, REPAIR_PERMISSION.work])) }),
    );
    renderApp();
    await onBoard();
    expect(screen.queryByTestId('repair.desk.board.newIntake')).toBeNull();
  });

  it('says a wrong PIN and keeps the pad', async () => {
    core = new FakeCore(ready());
    core.answers['session.submitPin'] = () => ({
      kind: 'wrong',
      state: 'ok',
      lockedOut: false,
    });
    renderApp();
    fireEvent.click(screen.getByText('Budi Santoso'));
    for (const key of '000000') fireEvent.keyDown(window, { key });
    await waitFor(() => expect(screen.getByTestId('pin.message').textContent).not.toBe(''));
    expect(screen.getByTestId('pin.message').getAttribute('role')).toBe('alert');
    expect(screen.queryByTestId('desktop.shell')).toBeNull();
  });

  it('locks to the people list with no way back into the last person', async () => {
    core = new FakeCore(ready({ session: session(signedIn(OWNER, ALL)) }));
    renderApp();
    await screen.findByTestId('desktop.shell');
    core.session({ active: null, locked: true, lockReason: 'manual_lock', permissions: [] });
    expect(screen.getByTestId('switcher').textContent).toContain('Pilih nama Anda');
    // They locked it themselves: nothing about a screen left alone.
    expect(screen.getByTestId('switcher').textContent).not.toContain('lama tidak digunakan');
    expect(screen.queryByTestId('switcher.back')).toBeNull();
    expect(screen.queryByTestId('desktop.shell')).toBeNull();
  });

  /** Pengaturan › Biaya pembatalan with an amount typed and not saved. */
  async function typeCancelFee(): Promise<HTMLInputElement> {
    await screen.findByTestId('desktop.shell');
    fireEvent.pointerDown(screen.getByTestId('desktop.person'), {
      button: 0,
      pointerType: 'mouse',
    });
    fireEvent.click(await screen.findByText('Pengaturan'));
    fireEvent.click(await screen.findByTestId('desktop.settings.nav.fees'));
    await waitFor(() => expect(feeBoxes().length).toBeGreaterThan(0));
    const box = feeBoxes()[0]!;
    fireEvent.change(box, { target: { value: '25.000' } });
    return box;
  }
  /** Whether an element, or something it is in, is not displayed at all. */
  const hidden = (element: HTMLElement | null): boolean =>
    element !== null && (element.style.display === 'none' || hidden(element.parentElement));
  const feeBoxes = (): HTMLInputElement[] => [
    ...screen.getByTestId('desktop.settings.page').querySelectorAll<HTMLInputElement>('input'),
  ];

  it('gives the same person their page back after an idle lock, hidden until their PIN', async () => {
    core = new FakeCore(ready({ session: session(signedIn(OWNER, ALL)) }));
    renderApp();
    await typeCancelFee();
    expect(screen.getByTestId('desktop.settings').getAttribute('data-unsaved')).toBe('true');
    core.session({ active: null, locked: true, lockReason: 'idle_lock', permissions: [] });
    expect(screen.getByTestId('switcher').textContent).toContain('lama tidak digunakan');
    // Out of sight, of the keyboard and of a screen reader.
    expect(hidden(screen.getByTestId('desktop.shell'))).toBe(true);
    fireEvent.keyDown(window, { key: '1', altKey: true });
    // Closing the app or a quiet-time update still know there is something unsaved.
    await waitFor(() => expect(document.querySelector('[data-unsaved="true"]')).toBeTruthy());

    // Signed in again, their rights read a moment later.
    core.session({ ...signedIn(OWNER, []), locked: false, lockReason: null, rightsRead: false });
    expect(screen.getByTestId('boot')).toBeTruthy();
    expect(hidden(screen.getByTestId('desktop.shell'))).toBe(true);
    core.session({ ...signedIn(OWNER, ALL), rightsRead: true });
    expect(screen.queryByTestId('boot')).toBeNull();
    expect(hidden(screen.getByTestId('desktop.shell'))).toBe(false);
    expect(feeBoxes()[0]!.value).toContain('25.000');
  });

  it("hides an open dialog at the idle lock, and never gives anyone else the first person's page", async () => {
    core = new FakeCore(ready({ session: session(signedIn(OWNER, ALL)) }));
    renderApp();
    await typeCancelFee();
    fireEvent.click(navButton('Servisan'));
    const asking = await screen.findByTestId('desktop.settings.discard');
    core.session({ active: null, locked: true, lockReason: 'idle_lock', permissions: [] });
    expect(hidden(asking)).toBe(true);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('alertdialog')).toBeNull();

    core.session({ ...signedIn(TECH, ALL), locked: false, lockReason: null });
    expect(screen.queryByTestId('desktop.settings')).toBeNull();
    // Nor is it there when the first person comes back after them.
    core.session({ active: null, locked: true, lockReason: 'idle_lock', permissions: [] });
    core.session({ ...signedIn(OWNER, ALL), locked: false, lockReason: null });
    expect(screen.queryByTestId('desktop.settings')).toBeNull();
  });

  it.each([
    ['a shared PC', 'windows' as const, false],
    ["one person's own browser", 'web' as const, true],
  ])(
    "drops an open chat behind %s's idle lock, unless it is one person's own (%s, kept: %s)",
    async (_name, platform, kept) => {
      core = new FakeCore(ready({ platform, session: session(signedIn(OWNER, ALL)) }));
      renderApp();
      await screen.findByTestId('desktop.shell');
      fireEvent.click(await screen.findByTestId('nav.chat'));
      await screen.findByTestId('desktop.chat');
      core.session({ active: null, locked: true, lockReason: 'idle_lock', permissions: [] });
      expect(screen.getByTestId('desktop.shell')).toBeTruthy();
      await waitFor(() => expect(screen.queryByTestId('desktop.chat') !== null).toBe(kept));

      // Back where they were, read from the server again where it was dropped.
      core.session({ ...signedIn(OWNER, ALL), locked: false, lockReason: null });
      expect(hidden(await screen.findByTestId('desktop.chat'))).toBe(false);
    },
  );

  it('keeps no password being typed behind the idle lock', async () => {
    core = new FakeCore(ready({ session: session(signedIn(OWNER, ALL)) }));
    renderApp();
    fireEvent.click(await screen.findByTestId('nav.settings'));
    fireEvent.click(await screen.findByTestId('desktop.settings.changePassword'));
    fireEvent.change(await screen.findByTestId('desktop.changePassword.current'), {
      target: { value: 'rahasia-toko' },
    });
    core.session({ active: null, locked: true, lockReason: 'idle_lock', permissions: [] });
    const typed = () =>
      [...document.querySelectorAll('input')].filter((box) => box.value === 'rahasia-toko');
    await waitFor(() => expect(typed()).toEqual([]));
  });

  it('asks about unsaved changes before "Kunci layar" locks', async () => {
    core = new FakeCore(ready({ session: session(signedIn(OWNER, ALL)) }));
    renderApp();
    await typeCancelFee();
    fireEvent.pointerDown(screen.getByTestId('desktop.person'), {
      button: 0,
      pointerType: 'mouse',
    });
    fireEvent.click(await screen.findByText('Kunci layar'));
    await screen.findByTestId('desktop.settings.discard');
    expect(core.methods()).not.toContain('session.lock');
  });

  it('Ctrl+L locks at once, and asks about unsaved changes first', async () => {
    core = new FakeCore(ready({ session: session(signedIn(OWNER, ALL)) }));
    renderApp();
    await screen.findByTestId('desktop.shell');
    fireEvent.keyDown(window, { key: 'l', ctrlKey: true });
    await waitFor(() => expect(core.methods()).toContain('session.lock'));
    cleanup();

    core = new FakeCore(ready({ session: session(signedIn(OWNER, ALL)) }));
    renderApp();
    await typeCancelFee();
    fireEvent.keyDown(window, { key: 'l', ctrlKey: true });
    await screen.findByTestId('desktop.settings.discard');
    expect(core.methods()).not.toContain('session.lock');
  });

  it('switches person from the menu and goes back without a PIN', async () => {
    core = new FakeCore(ready({ session: session(signedIn(OWNER, ALL)) }));
    renderApp();
    await screen.findByTestId('desktop.shell');
    fireEvent.pointerDown(screen.getByTestId('desktop.person'), {
      button: 0,
      pointerType: 'mouse',
    });
    fireEvent.click(await screen.findByText('Ganti karyawan'));
    expect(screen.getByTestId('switcher')).toBeTruthy();
    fireEvent.click(screen.getByTestId('switcher.back'));
    expect(screen.getByTestId('desktop.shell')).toBeTruthy();
  });

  it('keeps a half-done intake on the PC, naming who started it, for whoever signs in next', async () => {
    core = new FakeCore(ready({ session: session(signedIn(OWNER, ALL)) }));
    renderApp();
    await onBoard();
    await screen.findByTestId('repair.desk.board.newIntake');
    fireEvent.keyDown(window, { key: 'F2' });
    fireEvent.change(await screen.findByTestId('repair.desk.intake.name'), {
      target: { value: 'Yakobus Mandowen' },
    });
    const writes = core.calls.filter((call) => call.method === 'session.updateDeviceDraft');
    const [moduleId, kept] = writes.at(-1)!.args as [string, Record<string, unknown>];
    expect(moduleId).toBe('repair');
    expect(kept['startedBy']).toEqual({ userId: OWNER.id, name: OWNER.name });
    expect(JSON.stringify(kept)).toContain('Yakobus Mandowen');
    // Not in the owner's own workspace: it belongs to the PC.
    expect(core.calls.some((call) => call.method === 'session.updateWorkspace')).toBe(false);

    // The same person back after a lock: the intake reopens, with no "started by" line.
    core.session({ active: null, locked: true, permissions: [] });
    core.session({ ...signedIn(OWNER, ALL), locked: false, deviceDrafts: { repair: kept } });
    expect(((await screen.findByTestId('repair.desk.intake.name')) as HTMLInputElement).value).toBe(
      'Yakobus Mandowen',
    );
    expect(screen.queryByTestId('repair.desk.intake.startedBy')).toBeNull();

    // A colleague: it waits on the board, and carrying on says whose it was.
    core.session({ active: null, locked: true, permissions: [] });
    core.session({ ...signedIn(TECH, ALL), locked: false, deviceDrafts: { repair: kept } });
    await onBoard();
    const resume = await screen.findByTestId('repair.desk.board.newIntake');
    expect(resume.textContent).toContain('Lanjutkan servisan baru');
    fireEvent.click(resume);
    expect(((await screen.findByTestId('repair.desk.intake.name')) as HTMLInputElement).value).toBe(
      'Yakobus Mandowen',
    );
    expect(screen.getByTestId('repair.desk.intake.startedBy').textContent).toBe(
      `Dimulai oleh ${OWNER.name}`,
    );
    // Their changes keep the starter's name.
    fireEvent.change(screen.getByTestId('repair.desk.intake.name'), {
      target: { value: 'Yakobus M.' },
    });
    const after = core.calls.filter((call) => call.method === 'session.updateDeviceDraft');
    const latest = after.at(-1)!.args[1] as Record<string, unknown>;
    expect(latest['startedBy']).toEqual({ userId: OWNER.id, name: OWNER.name });
    expect(JSON.stringify(latest)).toContain('Yakobus M.');
  });

  it('shows the servisan a kept intake already opened instead of opening it twice', async () => {
    core = new FakeCore(ready({ session: session(signedIn(OWNER, ALL)) }));
    renderApp();
    await onBoard();
    fireEvent.keyDown(window, { key: 'F2' });
    fireEvent.change(await screen.findByTestId('repair.desk.intake.name'), {
      target: { value: 'Yakobus Mandowen' },
    });
    const writes = core.calls.filter((call) => call.method === 'session.updateDeviceDraft');
    const kept = writes.at(-1)!.args[1] as Record<string, unknown>;
    // The draft carries its servisan's id from the start, so a save can be recognised later.
    expect(typeof kept['ticketId']).toBe('string');

    // The PC closed between opening the servisan and clearing the draft: bringing the draft back
    // shows that servisan and offers nothing to save a second time.
    const opened = (await core.demo.query('listTickets', {})).rows[0] as { id: string };
    core.session({ active: null, locked: true, permissions: [] });
    core.session({
      ...signedIn(OWNER, ALL),
      locked: false,
      deviceDrafts: { repair: { ...kept, ticketId: opened.id } },
    });
    await waitFor(() => expect(screen.queryByTestId('repair.desk.intake')).toBeNull());
    await screen.findByTestId('repair.desk.ticket');
    const cleared = core.calls.filter((call) => call.method === 'session.updateDeviceDraft');
    expect(cleared.at(-1)!.args[1]).toBeNull();
  });

  it("brings back an intake an older version kept in the person's own workspace, and moves it to the PC", async () => {
    const draft = { ...emptyIntakeDraft(), customer: { kind: 'new', name: 'Ester', phone: '' } };
    const workspace = { ownerUserId: OWNER.id, route: 'home', drafts: { repair: draft } };
    core = new FakeCore(
      ready({ session: session({ ...signedIn(OWNER, ALL), workspace: workspace as never }) }),
    );
    renderApp();
    expect(((await screen.findByTestId('repair.desk.intake.name')) as HTMLInputElement).value).toBe(
      'Ester',
    );
    await waitFor(() => {
      const cleared = core.calls.find((call) => call.method === 'session.updateWorkspace');
      expect((cleared?.args[0] as { drafts: Record<string, unknown> }).drafts['repair']).toBeNull();
    });
    const moved = core.calls.find((call) => call.method === 'session.updateDeviceDraft');
    expect(JSON.stringify(moved?.args[1])).toContain('Ester');
  });

  it('keeps a held cart when Jual is left for Servisan and opened again', async () => {
    registerInventoryCatalog({ id: idInventoryCatalog, en: enInventoryCatalog });
    registerSalesCatalog({ id: idSalesCatalog, en: enSalesCatalog });
    registerMoneyCatalog({ id: idMoneyCatalog, en: enMoneyCatalog });
    const selling = [
      ...ALL,
      ...Object.keys(INVENTORY_PERMISSIONS),
      ...Object.keys(SALES_PERMISSIONS),
    ];
    core = new FakeCore(ready({ session: session(signedIn(OWNER, selling)) }));
    // The core keeps what the PC writes and reports it back a moment later, as the real one does.
    core.answers['session.updateDeviceDraft'] = (moduleId, draft) => {
      setTimeout(() => {
        const drafts = core.state.session?.deviceDrafts ?? {};
        core.session({ deviceDrafts: { ...drafts, [moduleId as string]: draft } });
      });
    };
    renderApp();
    await onBoard();
    fireEvent.click(await screen.findByRole('button', { name: 'Jual' }));
    const table = await screen.findByTestId('sales.desk.sell.table');
    fireEvent.click(within(table).getAllByRole('row')[1]!);
    const hold = await screen.findByTestId('sales.desk.sell.cart.hold');
    await waitFor(() => expect((hold as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(hold);
    const carts = (await screen.findByTestId('sales.desk.sell.heldOpen')).getAttribute(
      'aria-label',
    );
    expect(carts).toMatch(/\(\d+\)$/);
    await waitFor(() =>
      expect(JSON.stringify(core.state.session?.deviceDrafts?.['sales'])).toContain('held-'),
    );

    fireEvent.click(navButton('Servisan'));
    await onBoard();
    fireEvent.click(navButton('Jual'));
    // The held cart is still there: the button counts the same carts as before leaving.
    expect((await screen.findByTestId('sales.desk.sell.heldOpen')).getAttribute('aria-label')).toBe(
      carts,
    );
  });

  it("prices a held cart at its customer's category now, not the one they had when it was held", async () => {
    registerInventoryCatalog({ id: idInventoryCatalog, en: enInventoryCatalog });
    registerSalesCatalog({ id: idSalesCatalog, en: enSalesCatalog });
    registerMoneyCatalog({ id: idMoneyCatalog, en: enMoneyCatalog });
    const selling = [
      ...ALL,
      ...Object.keys(INVENTORY_PERMISSIONS),
      ...Object.keys(SALES_PERMISSIONS),
    ];
    const customer = { id: 'cust-1', name: 'Toko Sinar', phone: null, categoryId: 'c-reseller' };
    const held = {
      key: 'held-1',
      customer,
      lines: [{ itemId: 'item-1', name: 'Tempered glass', qty: 1, onHand: 5 }],
      total: 10_000,
      heldAt: 1,
    };
    core = new FakeCore(
      ready({
        session: session({
          ...signedIn(OWNER, selling),
          deviceDrafts: { sales: { current: null, held: [held] } },
        }),
      }),
    );
    const umum = (
      (await core.demo.sales!.query('priceCategories', {})).rows as readonly PriceCategoryRow[]
    ).find((row) => row.isUmum)!.id;
    // Held at Reseller; the owner has since put them back at Umum.
    core.answers['sales.query'] = (_user, name, input) =>
      name === 'customerTerms'
        ? { rows: [{ customerId: customer.id, categoryId: umum, ownBonLimit: null, bonLimit: 0 }] }
        : core.demo.sales!.query(name as never, input as never);
    renderApp();
    await onBoard();
    fireEvent.click(await screen.findByRole('button', { name: 'Jual' }));
    fireEvent.click(await screen.findByTestId('sales.desk.sell.heldOpen'));
    fireEvent.click(await screen.findByTestId('sales.desk.sell.held.held-1'));
    const picked = await screen.findByTestId('sales.desk.sell.cart.customer');
    await waitFor(() => expect(picked.textContent).toContain('Harga Umum'));
    expect(picked.textContent).toContain('Toko Sinar');
  });

  it('keeps an emptied cart on record with all it held, and lets a slip of the finger go', async () => {
    registerInventoryCatalog({ id: idInventoryCatalog, en: enInventoryCatalog });
    registerSalesCatalog({ id: idSalesCatalog, en: enSalesCatalog });
    registerMoneyCatalog({ id: idMoneyCatalog, en: enMoneyCatalog });
    const selling = [
      ...ALL,
      ...Object.keys(INVENTORY_PERMISSIONS),
      ...Object.keys(SALES_PERMISSIONS),
    ];
    const cart = (key: string, rungAt: number, itemIds: readonly string[]) => ({
      key,
      customer: null,
      lines: itemIds.map((itemId) => ({ itemId, name: `Barang ${itemId}`, qty: 2, onHand: 5 })),
      total: null,
      rungAt,
      removed: [],
      heldAt: 1,
    });
    core = new FakeCore(
      ready({
        session: session({
          ...signedIn(OWNER, selling),
          deviceDrafts: {
            sales: {
              current: null,
              held: [
                cart('one-by-one', 0, ['a', 'b']),
                cart('at-once', Date.now(), ['c']),
                cart('slip', Date.now(), ['d']),
              ],
            },
          },
        }),
      }),
    );
    const recorded: unknown[] = [];
    core.answers['sales.run'] = (_user, name, input) => {
      if (name === 'recordEmptiedCart') recorded.push(input);
      return {};
    };
    renderApp();
    await onBoard();
    fireEvent.click(await screen.findByRole('button', { name: 'Jual' }));
    const carryOn = async (key: string) => {
      fireEvent.click(await screen.findByTestId('sales.desk.sell.heldOpen'));
      fireEvent.click(await screen.findByTestId(`sales.desk.sell.held.${key}`));
    };
    const takeOff = async (itemId: string) =>
      fireEvent.click(await screen.findByTestId(`sales.desk.sell.cart.line.${itemId}.remove`));
    const line = (itemId: string) => ({
      itemId,
      name: `Barang ${itemId}`,
      qty: 2,
      unitPrice: expect.any(Number) as number,
    });

    await carryOn('one-by-one');
    await takeOff('a');
    expect(recorded).toEqual([]);
    // Cut to one, set aside and carried on with: its record still says all it held.
    fireEvent.click(await screen.findByTestId('sales.desk.sell.cart.line.b.qty.decrease'));
    fireEvent.click(await screen.findByTestId('sales.desk.sell.cart.hold'));
    fireEvent.click(await screen.findByTestId('sales.desk.sell.heldOpen'));
    fireEvent.click(await screen.findByTestId(/^sales\.desk\.sell\.held\.held-/));
    await takeOff('b');
    await waitFor(() => expect(recorded).toEqual([{ lines: [line('b'), line('a')] }]));

    await carryOn('slip');
    await takeOff('d');
    await carryOn('at-once');
    fireEvent.click(await screen.findByTestId('sales.desk.sell.cart.clear'));
    fireEvent.click(await screen.findByTestId('sales.desk.sell.cart.clearConfirm.confirm'));
    await waitFor(() => expect(recorded).toHaveLength(2));
    expect(recorded[1]).toEqual({ lines: [line('c')] });
  });

  it("never shows one person's draft to another", async () => {
    const draft = { ownerUserId: 'u-owner', route: 'home', drafts: { repair: { name: 'x' } } };
    core = new FakeCore(
      ready({ session: session({ ...signedIn(TECH, ALL), workspace: draft as never }) }),
    );
    renderApp();
    await onBoard();
    expect(screen.queryByTestId('repair.desk.intake')).toBeNull();
  });
});

describe('setting up a newly registered PC', () => {
  it('opens the setup for the owner who registered it, then the counter once it is done', async () => {
    core = new FakeCore(
      ready({ setupFor: OWNER.id, session: session({ ...signedIn(OWNER, ALL) }) }),
    );
    renderApp();
    await screen.findByTestId('desktop.setup.printer');
    expect(screen.getByTestId('desktop.setup.step').textContent).toBe('Langkah 1 dari 2');
    fireEvent.click(screen.getByTestId('desktop.setup.next'));
    await screen.findByTestId('desktop.setup.capture');
    // No webcam here: photos and signatures come from a store phone.
    expect((await screen.findByTestId('desktop.setup.phone')).textContent).toContain('HP toko');
    expect(screen.getByTestId('desktop.setup.signature').textContent).toContain('HP toko');
    fireEvent.click(screen.getByTestId('desktop.setup.back'));
    await screen.findByTestId('desktop.setup.printer');
    fireEvent.click(screen.getByTestId('desktop.setup.next'));
    fireEvent.click(await screen.findByTestId('desktop.setup.next'));
    await screen.findByTestId('desktop.setup.done');
    expect(screen.getByTestId('desktop.setup.done.photos').textContent).toContain('HP toko');
    expect(core.methods()).not.toContain('device.finishSetup');
    fireEvent.click(screen.getByTestId('desktop.setup.start'));
    await onBoard();
    expect(core.methods()).toContain('device.finishSetup');
  });

  it('can be put off, and opened again from Settings', async () => {
    core = new FakeCore(
      ready({ setupFor: OWNER.id, session: session({ ...signedIn(OWNER, ALL) }) }),
    );
    renderApp();
    fireEvent.click(await screen.findByTestId('desktop.setup.later'));
    await onBoard();
    expect(core.methods()).toContain('device.finishSetup');
    core.set({ setupFor: null });
    fireEvent.click(screen.getByTestId('nav.settings'));
    fireEvent.click(await screen.findByTestId('desktop.settings.nav.computer'));
    fireEvent.click(await screen.findByTestId('desktop.settings.setup'));
    await screen.findByTestId('desktop.setup.printer');
  });

  it('lists the store basics still missing, each opening its setting', async () => {
    core = new FakeCore(
      ready({ setupFor: OWNER.id, session: session({ ...signedIn(OWNER, ALL) }) }),
    );
    renderApp();
    fireEvent.click(await screen.findByTestId('desktop.setup.next'));
    fireEvent.click(await screen.findByTestId('desktop.setup.next'));
    await screen.findByTestId('desktop.setup.done');
    fireEvent.click(await screen.findByTestId('desktop.setup.basics.logo'));
    await screen.findByTestId('repair.desk.slip');
    // Going to fill one in ends the setup, as starting would.
    expect(core.methods()).toContain('device.finishSetup');
  });

  it('says the server refused the PIN, not "Perlu internet", and signs in again from there', async () => {
    const buying = [
      ...ALL,
      ...Object.keys(INVENTORY_PERMISSIONS),
      ...Object.keys(PURCHASING_PERMISSIONS),
    ];
    registerInventoryCatalog({ id: idInventoryCatalog, en: enInventoryCatalog });
    registerPurchasingCatalog({ id: idPurchasingCatalog, en: enPurchasingCatalog });
    core = new FakeCore(ready({ session: session(signedIn(OWNER, buying)) }));
    core.answers['purchasing.query'] = () =>
      Promise.reject(new DomainError('PIN_REFUSED', {}, 'the server did not take the PIN'));
    renderApp();
    await onBoard();
    await openPlace('Barang');
    fireEvent.click(await screen.findByRole('button', { name: 'Belanja' }));
    const panel = await screen.findByTestId('query.pinRefused');
    expect(panel.textContent).toContain('PIN Anda tidak diterima');
    expect(panel.textContent).not.toContain('Perlu internet');
    fireEvent.click(within(panel).getByRole('button', { name: 'Masuk lagi' }));
    expect(core.methods()).toEqual(expect.arrayContaining(['sync.requestManual', 'session.lock']));
    // Their PIN brings them back to Belanja, though "Kunci layar" itself keeps no page.
    const lock = { active: null, locked: true, lockReason: 'manual_lock' as const };
    core.session({ ...lock, permissions: [] });
    expect(screen.getByTestId('switcher')).toBeTruthy();
    const asked = () => core.methods().filter((method) => method === 'purchasing.query').length;
    const before = asked();
    core.session({ ...signedIn(OWNER, buying), locked: false, lockReason: null });
    expect(screen.getByTestId('query.pinRefused').closest('[style*="none"]')).toBeNull();
    // Read again with the PIN the server has now taken.
    await waitFor(() => expect(asked()).toBeGreaterThan(before));
    core.session({ ...lock, permissions: [] });
    expect(screen.queryByTestId('desktop.shell')).toBeNull();
    // Belanja asks the core which Gudangs the store may owe, so its bills can list them.
    expect(core.methods()).toContain('purchasing.gudangs');
  });

  it('does not stop anyone else with it', async () => {
    core = new FakeCore(
      ready({ setupFor: OWNER.id, session: session({ ...signedIn(TECH, ALL) }) }),
    );
    renderApp();
    await onBoard();
    expect(screen.queryByTestId('desktop.setup.printer')).toBeNull();
  });
});
