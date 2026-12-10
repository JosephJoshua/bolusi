import { closeClientDb, openClientDb, runClientMigrations, type ClientDb } from '@bolusi/db-client';
import { nodeColumnAead } from '@bolusi/test-support';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { openBetterSqlite3Driver } from '../../test/better-sqlite3-driver.js';
import { bluetoothChunks, bluetoothReceipts, type BluetoothPort } from './bluetooth-receipts.js';

const keyStore = { getDatabaseEncryptionKey: () => Promise.resolve('a'.repeat(64)) };
let db: ClientDb;

beforeEach(async () => {
  await closeClientDb();
  db = await openClientDb({
    driverFactory: openBetterSqlite3Driver,
    keyStore,
    aead: nodeColumnAead,
    location: ':memory:',
  });
  await runClientMigrations(db.driver, { now: () => 1 });
});

afterEach(async () => {
  await closeClientDb();
});

const job = {
  bytes: new Uint8Array([0x1b, 0x40, 0x41]),
  html: '<p>A</p>',
  jobName: 'Struk J-1',
  widthMm: 58 as const,
  heightMm: 80,
};

function setup(nearby = [{ id: 'AA:01', name: 'MTP-II' }]) {
  const port: BluetoothPort = {
    scan: vi.fn(() => Promise.resolve(nearby)),
    send: vi.fn(() => Promise.resolve()),
  };
  const dialog = vi.fn(() => Promise.resolve('unconfirmed' as const));
  return { port, dialog, receipts: bluetoothReceipts({ db: db.db, port, dialog }) };
}

describe('a phone’s Bluetooth receipt printer', () => {
  test('with none picked, receipts go through the print dialog', async () => {
    const { port, dialog, receipts } = setup();
    await expect(receipts.print(job)).resolves.toBe('unconfirmed');
    expect(dialog).toHaveBeenCalledWith(job);
    expect(port.send).not.toHaveBeenCalled();
    expect(await receipts.width()).toBe(58);
  });

  test('a picked printer gets the receipt’s bytes, and the pick and roll are remembered', async () => {
    const { port, dialog, receipts } = setup();
    expect(await receipts.printers!.list!()).toEqual([{ name: 'AA:01', label: 'MTP-II' }]);
    await receipts.printers!.choose('AA:01');
    await receipts.printers!.setWidth(80);
    // Another session of the app reads the same pick.
    const again = bluetoothReceipts({ db: db.db, port, dialog });
    expect(await again.printers!.chosen()).toBe('AA:01');
    expect(await again.width()).toBe(80);
    await expect(again.print(job)).resolves.toBe('done');
    expect(port.send).toHaveBeenCalledWith('AA:01', job.bytes);
    expect(dialog).not.toHaveBeenCalled();
  });

  test('the picked printer stays listed while it is out of reach, and can be cleared', async () => {
    const first = setup();
    await first.receipts.printers!.list!();
    await first.receipts.printers!.choose('AA:01');
    const away = bluetoothReceipts({
      db: db.db,
      port: { scan: () => Promise.resolve([{ id: 'BB:02', name: 'XP-58' }]), send: vi.fn() },
      dialog: first.dialog,
    });
    expect(await away.printers!.list!()).toEqual([
      { name: 'AA:01', label: 'MTP-II' },
      { name: 'BB:02', label: 'XP-58' },
    ]);
    await away.printers!.choose(null);
    expect(await away.printers!.chosen()).toBeNull();
  });
});

describe('the bytes in writes a printer takes', () => {
  test('each piece fits the link, at most 180 bytes and never under 20', () => {
    const bytes = new Uint8Array(400).map((_, i) => i % 256);
    expect(bluetoothChunks(bytes, 23).map((c) => c.length)).toEqual(Array(20).fill(20));
    expect(bluetoothChunks(bytes, 512).map((c) => c.length)).toEqual([180, 180, 40]);
    expect(bluetoothChunks(bytes, 103).map((c) => c.length)).toEqual([100, 100, 100, 100]);
    expect(Array.from(bluetoothChunks(bytes, 512).flatMap((c) => Array.from(c)))).toEqual(
      Array.from(bytes),
    );
  });
});
