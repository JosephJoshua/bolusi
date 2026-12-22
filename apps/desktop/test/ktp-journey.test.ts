// @vitest-environment node
// "Baca KTP" on a shared counter PC, over a real server: the Kasir keeps a customer's KTP while the
// connection is down; once it is sent, the PC holds neither the NIK nor the photo, and only the
// owner opens them again, signed in and online.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterAll, beforeAll, expect, test } from 'vitest';

import {
  act,
  expectNothingRefused,
  JourneyRig,
  photo,
  read,
  settle,
  signIn,
  switchTo,
  until,
} from './journey-kit.js';

const rig = new JourneyRig();

beforeAll(() => rig.start(), 120_000);
afterAll(() => rig.close());

const CASHIER_PIN = '135790';
const NIK = '9271011203900001';

test('a KTP kept at the counter leaves the PC once sent, and only the owner reads it', async () => {
  const { lane } = rig;
  const owner = lane.ownerUserId;
  const counter = await rig.openDevice('PC Kasir');
  await signIn(counter, owner, lane.pin);
  await settle(counter);
  const staff = await counter.call<{ roles: { id: string; key: string }[] }>('staff.list', owner);
  const { userId: cashier } = await counter.call<{ userId: string }>('staff.create', owner, {
    name: 'Maria Kambu',
    roleIds: [staff.roles.find((role) => role.key === 'cashier')!.id],
  });
  await counter.call('session.resetPin', owner, cashier, CASHIER_PIN);
  const { customerId } = (await act(counter, 'sales')('addSaleCustomer', {
    name: 'Yakobus Mandowen',
    phone: '0813-4455-6677',
  })) as { customerId: string };
  await settle(counter);

  await switchTo(counter, cashier, CASHIER_PIN);
  await settle(counter);
  await counter.setOnline(false);
  const ktp = await photo(counter);
  await act(counter, 'sales')('keepCustomerKtp', {
    customerId,
    nik: NIK,
    name: 'YAKOBUS CONTOH',
    photo: ktp,
  });
  // Still to be sent: the photo is safe on the PC.
  expect(await counter.call('media.hasLocal', cashier, ktp.mediaId)).toBe(true);
  await counter.setOnline(true);
  await settle(counter);
  await expectNothingRefused(counter);

  // Sent: the photo is gone from the PC, the server does not give it back, and the NIK is nowhere.
  await until(
    () => counter.call('media.hasLocal', cashier, ktp.mediaId),
    (here) => here === false,
    'the KTP photo to leave the PC',
  );
  const ref = { kind: 'signed', ...ktp };
  expect(await counter.call('repair.loadThumbnail', cashier, ref)).toEqual({ kind: 'unavailable' });
  const [page] = await read(counter, 'sales', 'customer', { customerId });
  expect(page?.['ktpAt']).toEqual(expect.any(Number));
  await expect(read(counter, 'sales', 'customerKtp', { customerId })).rejects.toThrow();
  for (const file of readdirSync(counter.dataDir, { recursive: true, withFileTypes: true })) {
    if (!file.isFile()) continue;
    const bytes = readFileSync(join(file.parentPath, file.name));
    expect({ file: file.name, holdsNik: bytes.includes(NIK) }).toEqual({
      file: file.name,
      holdsNik: false,
    });
  }

  // The owner, signed in on the same PC.
  await switchTo(counter, owner, lane.pin);
  const kept = await until(
    () => read(counter, 'sales', 'customerKtp', { customerId }).catch(() => []),
    (rows) => rows.length > 0,
    'the owner to read the KTP',
  );
  expect(kept).toMatchObject([{ nik: NIK, name: 'YAKOBUS CONTOH', recordedBy: cashier }]);
  expect(await counter.call('repair.loadThumbnail', owner, ref)).toMatchObject({ kind: 'ready' });

  // Back to the Kasir: what the owner opened did not stay.
  await switchTo(counter, cashier, CASHIER_PIN);
  await expect(read(counter, 'sales', 'customerKtp', { customerId })).rejects.toThrow();
  expect(await counter.call('repair.loadThumbnail', cashier, ref)).toEqual({ kind: 'unavailable' });
});
