// The Bluetooth binding for `BluetoothPort`: react-native-ble-plx finds the receipt printers nearby
// and writes a receipt's ESC/POS bytes to one. Native only; the pick, the roll and the fallback to
// the print dialog live in packages/device bootstrap/bluetooth-receipts.ts.
//
// Bluetooth Low Energy, not classic Bluetooth, so the same printer works from iPhones too: most
// cheap 58 mm printers sold as "dual mode" take both.
import { bluetoothChunks, type BluetoothPort } from '@bolusi/device/bootstrap/bluetooth-receipts';
import { bytesToBase64 } from '@bolusi/core';
import { PrinterProblem } from '@bolusi/modules/repair/screens';
import { PermissionsAndroid, Platform } from 'react-native';
import {
  BleErrorCode,
  BleManager,
  State,
  type BleError,
  type Characteristic,
  type Device,
  type Service,
} from 'react-native-ble-plx';

/** How long a search looks before it lists what answered. */
export const SCAN_MS = 4_000;
/** How long a printer may take to answer a connect. */
const CONNECT_MS = 8_000;
/** How long a printer may take over a job once connected: some time, and more for a longer one. */
const jobMs = (bytes: Uint8Array): number => 10_000 + bytes.length * 5;
/** The link size asked for: Android starts at 23 bytes, which makes a receipt slow to send. */
const WANTED_MTU = 185;
/** The pause after each write a printer does not acknowledge. */
const UNACKED_GAP_MS = 20;
/**
 * How long the link stays up after the last piece. The phone may still be sending the end of the job
 * when the last write is answered, and closing the link drops what has not left: the receipt's last
 * lines and its cut.
 */
export const LINGER_MS = 600;

let manager: BleManager | null = null;
function ble(): BleManager {
  manager ??= new BleManager();
  return manager;
}

/** How long the radio may take to say whether it is on: iOS says so once its own question is answered. */
const STATE_MS = 30_000;

/** Android 12+ asks for scan and connect at run time; older Android has them, and iOS asks itself. */
async function allowed(): Promise<boolean> {
  if (Platform.OS !== 'android' || Number(Platform.Version) < 31) return true;
  const granted = await PermissionsAndroid.requestMultiple([
    PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN,
    PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
  ]);
  return Object.values(granted).every((one) => one === PermissionsAndroid.RESULTS.GRANTED);
}

/** Android 11 and older look for Bluetooth devices only for an app that may use the location. */
async function mayScan(): Promise<boolean> {
  if (Platform.OS !== 'android' || Number(Platform.Version) >= 31) return true;
  const answer = await PermissionsAndroid.request(
    PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,
  );
  return answer === PermissionsAndroid.RESULTS.GRANTED;
}

/** The radio's state once it is known: a radio just started, or restarting, has not said yet. */
async function radioState(radio: BleManager): Promise<State> {
  const now = await radio.state();
  if (now !== State.Unknown && now !== State.Resetting) return now;
  return new Promise((resolve) => {
    const settle = (state: State): void => {
      clearTimeout(timer);
      changes.remove();
      resolve(state);
    };
    const timer = setTimeout(() => settle(State.Unknown), STATE_MS);
    const changes = radio.onStateChange((state) => {
      if (state !== State.Unknown && state !== State.Resetting) settle(state);
    });
  });
}

function scanProblem(error: BleError): PrinterProblem {
  switch (error.errorCode) {
    case BleErrorCode.LocationServicesDisabled:
      return new PrinterProblem('locationOff');
    case BleErrorCode.BluetoothPoweredOff:
    case BleErrorCode.BluetoothUnauthorized:
      return new PrinterProblem('bluetoothOff');
    default:
      return new PrinterProblem('failed');
  }
}

/** Bluetooth on and allowed, or a `bluetoothOff` problem the screens say plainly. */
async function ready(): Promise<BleManager> {
  if (!(await allowed())) throw new PrinterProblem('bluetoothOff');
  const radio = ble();
  if ((await radioState(radio)) !== State.PoweredOn) throw new PrinterProblem('bluetoothOff');
  return radio;
}

/** The full form of a 16-bit Bluetooth id. */
const uuid16 = (short: string): string => `0000${short}-0000-1000-8000-00805f9b34fb`;

/** The services receipt printers take print data on, the usual ones for cheap 58 mm printers. */
const PRINT_SERVICES: readonly string[] = [
  uuid16('18f0'),
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
  '49535343-fe7d-4ae5-8fa9-9fafd205e455',
  uuid16('ff00'),
  uuid16('ffe0'),
];
/** What every device has beside its own work: its name, its links, about it, its battery. */
const NOT_FOR_PRINTING: readonly string[] = ['1800', '1801', '180a', '180f'].map(uuid16);

/**
 * The characteristic a printer takes print data on: one that accepts writes, on a known print
 * service first, and never on a service every device has, where a receipt would become its name.
 */
async function printChannel(device: Device): Promise<Characteristic> {
  const rank = (service: Service): number => {
    const at = PRINT_SERVICES.indexOf(service.uuid.toLowerCase());
    return at === -1 ? PRINT_SERVICES.length : at;
  };
  const services = (await device.services())
    .filter((service) => !NOT_FOR_PRINTING.includes(service.uuid.toLowerCase()))
    .sort((a, b) => rank(a) - rank(b));
  for (const service of services) {
    for (const one of await service.characteristics()) {
      if (one.isWritableWithResponse || one.isWritableWithoutResponse) return one;
    }
  }
  throw new PrinterProblem('failed');
}

function within<T>(work: Promise<T>, ms: number, problem: PrinterProblem): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(problem), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

export const blePrinterPort: BluetoothPort = {
  async scan() {
    const radio = await ready();
    if (!(await mayScan())) throw new PrinterProblem('locationOff');
    const found = new Map<string, string>();
    await new Promise<void>((resolve, reject) => {
      const done = setTimeout(resolve, SCAN_MS);
      const fail = (problem: PrinterProblem): void => {
        clearTimeout(done);
        reject(problem);
      };
      const listen = (error: BleError | null, device: Device | null): void => {
        if (error !== null) {
          fail(scanProblem(error));
          return;
        }
        // A printer advertises a name; unnamed devices nearby are headphones, watches and such.
        const name = device?.localName ?? device?.name ?? null;
        if (device !== null && name !== null && name.trim() !== '') found.set(device.id, name);
      };
      radio
        .startDeviceScan(null, { allowDuplicates: false }, listen)
        .catch(() => fail(new PrinterProblem('failed')));
    }).finally(() => radio.stopDeviceScan());
    return [...found].map(([id, name]) => ({ id, name }));
  },

  async send(id, bytes) {
    const radio = await ready();
    let device: Device;
    try {
      device = await within(
        radio.connectToDevice(id, { requestMTU: WANTED_MTU, timeout: CONNECT_MS }),
        CONNECT_MS + 1_000,
        new PrinterProblem('printerMissing'),
      );
    } catch (error) {
      throw error instanceof PrinterProblem ? error : new PrinterProblem('printerMissing');
    }
    const write = async (): Promise<void> => {
      await device.discoverAllServicesAndCharacteristics();
      const channel = await printChannel(device);
      for (const chunk of bluetoothChunks(bytes, device.mtu)) {
        const data = bytesToBase64(chunk);
        // With a response where the printer offers it: each piece waits for the printer to take
        // it, so a small printer's buffer never overflows mid-receipt.
        if (channel.isWritableWithResponse) {
          await channel.writeWithResponse(data);
        } else {
          await channel.writeWithoutResponse(data);
          // Nothing says when the printer took it: a short gap keeps its buffer from overflowing.
          await new Promise((resolve) => setTimeout(resolve, UNACKED_GAP_MS));
        }
      }
      await new Promise((resolve) => setTimeout(resolve, LINGER_MS));
    };
    try {
      // A printer that stops answering mid-job lets go, so the next job is not kept waiting.
      await within(write(), jobMs(bytes), new PrinterProblem('failed'));
    } catch (error) {
      throw error instanceof PrinterProblem ? error : new PrinterProblem('failed');
    } finally {
      await radio.cancelDeviceConnection(id).catch(() => undefined);
    }
  },
};
