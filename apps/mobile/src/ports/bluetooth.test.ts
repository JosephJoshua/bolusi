// Finding receipt printers: what an older Android needs first, and a radio that has not said yet.
import { PrinterProblem } from '@bolusi/modules/repair/screens';
import { beforeEach, describe, expect, test, vi } from 'vitest';

type Listen = (
  error: { errorCode: number } | null,
  device: { id: string; name: string } | null,
) => void;

const phone = vi.hoisted(() => ({
  os: { OS: 'android', Version: 30 as number | string },
  request: vi.fn(async () => 'granted'),
  states: ['PoweredOn'] as string[],
  scan: null as ((listen: unknown) => void) | null,
  stop: vi.fn(async () => undefined),
  services: [] as string[],
  written: [] as string[],
  closed: vi.fn(async () => undefined),
}));

vi.mock('react-native', async (original) => ({
  ...(await original<object>()),
  Platform: phone.os,
  PermissionsAndroid: {
    PERMISSIONS: { ACCESS_FINE_LOCATION: 'fine', BLUETOOTH_SCAN: 'scan', BLUETOOTH_CONNECT: 'c' },
    RESULTS: { GRANTED: 'granted' },
    request: phone.request,
    requestMultiple: vi.fn(async () => ({ scan: 'granted', c: 'granted' })),
  },
}));
vi.mock('react-native-ble-plx', () => ({
  State: { Unknown: 'Unknown', Resetting: 'Resetting', PoweredOn: 'PoweredOn' },
  BleErrorCode: {
    BluetoothUnauthorized: 101,
    BluetoothPoweredOff: 102,
    LocationServicesDisabled: 601,
  },
  BleManager: class {
    state = async (): Promise<string> => phone.states.shift() ?? 'PoweredOn';
    onStateChange(listener: (state: string) => void): { remove(): void } {
      queueMicrotask(() => phone.states.splice(0).forEach(listener));
      return { remove: () => undefined };
    }
    startDeviceScan = async (_ids: unknown, _options: unknown, listen: unknown): Promise<void> =>
      phone.scan?.(listen);
    stopDeviceScan = phone.stop;
    connectToDevice = async () => ({
      mtu: 185,
      discoverAllServicesAndCharacteristics: async () => undefined,
      services: async () =>
        phone.services.map((uuid) => ({
          uuid,
          characteristics: async () => [
            {
              isWritableWithResponse: true,
              writeWithResponse: async () => void phone.written.push(uuid),
            },
          ],
        })),
    });
    cancelDeviceConnection = phone.closed;
  },
}));

import { blePrinterPort, LINGER_MS, SCAN_MS } from './bluetooth.js';

const problemOf = (scan: Promise<unknown>): Promise<unknown> =>
  scan.then(
    () => null,
    (error: unknown) => (error instanceof PrinterProblem ? error.reason : error),
  );

beforeEach(() => {
  vi.useFakeTimers();
  phone.os.OS = 'android';
  phone.os.Version = 30;
  phone.states = ['PoweredOn'];
  phone.scan = (listen) => (listen as Listen)(null, { id: 'a1', name: 'RPP02N' });
  phone.request.mockReset().mockResolvedValue('granted');
  phone.stop.mockClear();
  return () => vi.useRealTimers();
});

async function scanned(): Promise<unknown> {
  const scan = blePrinterPort.scan();
  scan.catch(() => undefined);
  await vi.advanceTimersByTimeAsync(SCAN_MS);
  return scan;
}

describe('looking for printers', () => {
  test('asks for the location below Android 12, which finds nothing without it', async () => {
    expect(await scanned()).toEqual([{ id: 'a1', name: 'RPP02N' }]);
    expect(phone.request).toHaveBeenCalledWith('fine');
    phone.request.mockResolvedValue('denied');
    expect(await problemOf(scanned())).toBe('locationOff');
  });

  test('does not ask for it from Android 12, nor on an iPhone', async () => {
    phone.os.Version = 31;
    await scanned();
    phone.os.OS = 'ios';
    phone.os.Version = '17.5';
    await scanned();
    expect(phone.request).not.toHaveBeenCalled();
  });

  test('a scan the phone refuses says why, instead of finding nothing', async () => {
    phone.scan = (listen) => (listen as Listen)({ errorCode: 601 }, null);
    expect(await problemOf(scanned())).toBe('locationOff');
    phone.scan = (listen) => (listen as Listen)({ errorCode: 102 }, null);
    expect(await problemOf(scanned())).toBe('bluetoothOff');
    expect(phone.stop).toHaveBeenCalledTimes(2);
  });

  test('waits for a radio that has not said whether it is on', async () => {
    phone.os.OS = 'ios';
    phone.states = ['Unknown', 'Resetting', 'PoweredOn'];
    expect(await scanned()).toEqual([{ id: 'a1', name: 'RPP02N' }]);
    phone.states = ['Unknown', 'PoweredOff'];
    expect(await problemOf(scanned())).toBe('bluetoothOff');
  });
});

describe('sending a receipt', () => {
  const NAME = '00001800-0000-1000-8000-00805f9b34fb';
  const OTHER = '0000fee7-0000-1000-8000-00805f9b34fb';
  const PRINT = '000018F0-0000-1000-8000-00805F9B34FB';
  const sent = async (services: string[]): Promise<unknown> => {
    phone.os.Version = 31;
    phone.services = services;
    phone.written = [];
    const problem = problemOf(blePrinterPort.send('a1', Uint8Array.of(1, 2, 3)));
    await vi.advanceTimersByTimeAsync(LINGER_MS);
    return (await problem) ?? phone.written;
  };

  test('goes to the print service, not to the first that takes writes', async () => {
    expect(await sent([NAME, OTHER, PRINT])).toEqual([PRINT]);
    expect(await sent([NAME, OTHER])).toEqual([OTHER]);
  });

  test('keeps the link up until the end of the receipt has left the phone', async () => {
    phone.os.Version = 31;
    phone.services = [PRINT];
    phone.written = [];
    phone.closed.mockClear();
    const sending = blePrinterPort.send('a1', Uint8Array.of(1, 2, 3));
    await vi.advanceTimersByTimeAsync(LINGER_MS - 1);
    expect(phone.written).toEqual([PRINT]);
    expect(phone.closed).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await sending;
    expect(phone.closed).toHaveBeenCalledOnce();
  });

  test('is never written over the name of a device that is no printer', async () => {
    expect(await sent([NAME])).toBe('failed');
  });
});
