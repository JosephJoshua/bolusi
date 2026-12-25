// @vitest-environment node
// What a running PC takes from the server without a restart: its store's new name, a store just
// added in the switch, its own name after a rename whose answer was lost, and that the person
// signed in on it was deactivated.
import { afterAll, beforeAll, expect, test } from 'vitest';

import {
  approve,
  JourneyRig,
  OWNER_APPROVAL,
  settle,
  signIn,
  switchTo,
  until,
} from './journey-kit.js';

const rig = new JourneyRig();
beforeAll(() => rig.start(), 120_000);
afterAll(() => rig.close());

const PIN = '135790';

test('a renamed store, a new store and a lost rename reach a PC that is running', async () => {
  const owner = rig.lane.ownerUserId;
  const front = await rig.openDevice('PC Depan');
  await signIn(front, owner, rig.lane.pin);
  await settle(front);
  await front.call('approvalPin.set', owner, OWNER_APPROVAL, {
    kind: 'password',
    password: rig.lane.oneTimePassword,
  });
  expect(await approve(front)).toBe('opened');
  const back = await rig.openDevice('PC Belakang');
  await signIn(back, owner, rig.lane.pin);
  await settle(back);
  expect(await approve(back)).toBe('opened');

  const homeId = (await back.state()).session!.stores!.home.id;
  await front.call('staff.renameStore', owner, homeId, 'Toko Nama Baru');
  await front.call('staff.addStore', owner, 'Toko Tambahan', 'store');
  await settle(front);
  await settle(back);
  for (const device of [front, back]) {
    const state = await until(
      () => device.state(),
      (next) => next.deviceInfo?.storeName === 'Toko Nama Baru',
      'the new store name',
    );
    expect(state.session!.stores!.home.name).toBe('Toko Nama Baru');
    expect(state.session!.stores!.others.map((store) => store.name)).toContain('Toko Tambahan');
  }

  await back.dropNext(/\/v1\/devices\/me$/, 'afterServer');
  await expect(back.call('device.rename', owner, 'Kasir Dua')).rejects.toThrow();
  expect((await back.state()).deviceInfo?.deviceName).toBe('PC Belakang');
  await back.call('devices.list', owner);
  expect((await back.state()).deviceInfo?.deviceName).toBe('Kasir Dua');

  // Someone deactivated while signed in here is locked out, and the lock says why.
  const staff = await front.call<{ roles: { id: string; key: string }[] }>('staff.list', owner);
  const { userId: cashier } = await front.call<{ userId: string }>('staff.create', owner, {
    name: 'Maria Kambu',
    roleIds: [staff.roles.find((role) => role.key === 'cashier')!.id],
  });
  await front.call('session.resetPin', owner, cashier, PIN);
  await settle(front);
  await settle(back);
  await switchTo(back, cashier, PIN);
  await settle(back);
  await front.call('staff.setActive', owner, cashier, false);
  await settle(back);
  await until(
    () => back.state(),
    (next) => next.session?.locked === true && next.session.lockReason === 'removed',
    'the lock',
  );
}, 300_000);
