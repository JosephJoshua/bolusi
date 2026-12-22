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
import { BleManager, State, type Characteristic, type Device } from 'react-native-ble-plx';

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

let manager: BleManager | null = null;
function ble(): BleManager {
  manager ??= new BleManager();
  return manager;
}

/** Android 12+ asks for scan and connect at run time; older Android and iOS ask on first use. */
async function allowed(): Promise<boolean> {
  if (Platform.OS !== 'android' || Number(Platform.Version) < 31) return true;
  const granted = await PermissionsAndroid.requestMultiple([
    PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN,
    PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
  ]);
  return Object.values(granted).every((one) => one === PermissionsAndroid.RESULTS.GRANTED);
}

/** Bluetooth on and allowed, or a `bluetoothOff` problem the screens say plainly. */
async function ready(): Promise<BleManager> {
  if (!(await allowed())) throw new PrinterProblem('bluetoothOff');
  const radio = ble();
  if ((await radio.state()) !== State.PoweredOn) throw new PrinterProblem('bluetoothOff');
  return radio;
}

/** The characteristic a printer takes print data on: the first one that accepts writes. */
async function printChannel(device: Device): Promise<Characteristic> {
  for (const service of await device.services()) {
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
    const found = new Map<string, string>();
    await new Promise<void>((resolve) => {
      void radio.startDeviceScan(null, { allowDuplicates: false }, (error, device) => {
        if (error !== null) return;
        // A printer advertises a name; unnamed devices nearby are headphones, watches and such.
        const name = device?.localName ?? device?.name ?? null;
        if (device !== null && name !== null && name.trim() !== '') found.set(device.id, name);
      });
      setTimeout(resolve, SCAN_MS);
    });
    await radio.stopDeviceScan();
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
