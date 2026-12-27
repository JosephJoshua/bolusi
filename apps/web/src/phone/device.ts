// What the phone app takes from the phone itself, as a browser on that phone gives it: where it is,
// its files, and its camera and gallery for a profile photo.
import { pickLocalFile, smallPicture } from '@desktop/renderer/capture.js';
import type { CoreClient } from '@desktop/renderer/core-client.js';
import type { LocationAccess } from '@bolusi/modules/screen-kit';
import type { InventoryRuntime } from '@bolusi/modules/inventory/screens';
import { ASK_PHOTO_MAX_BYTES } from '@bolusi/schemas';

type Place = Awaited<ReturnType<LocationAccess['fix']>>;

const ASK_FOR_MS = 15_000;
/** A place read a moment ago is still where the phone is. */
const STILL_HERE_MS = 10_000;

/** The place found while the person was asked, for the reading that follows at once. */
let found: { readonly place: Place; readonly at: number } | null = null;

function locate(timeout: number): Promise<Place | GeolocationPositionError> {
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      ({ coords }) =>
        resolve({
          lat: coords.latitude,
          lng: coords.longitude,
          accuracyMeters: coords.accuracy,
        }),
      resolve,
      { enableHighAccuracy: true, timeout, maximumAge: STILL_HERE_MS },
    );
  });
}

export const browserLocation: LocationAccess = {
  async ask() {
    const answer = await locate(ASK_FOR_MS);
    if (answer === null || !('code' in answer)) {
      found = { place: answer, at: Date.now() };
      return 'granted';
    }
    // A place not found in time is the next step's to say.
    return answer.code === answer.PERMISSION_DENIED
      ? 'denied'
      : answer.code === answer.POSITION_UNAVAILABLE
        ? 'off'
        : 'granted';
  },
  async fix(timeoutMs) {
    if (found !== null && Date.now() - found.at < STILL_HERE_MS) return found.place;
    const answer = await locate(timeoutMs);
    return answer !== null && 'code' in answer ? null : answer;
  },
};

/** The same for what the core records: it signs the place found onto a clock ("Absen"). */
export const coreLocation = (client: Pick<CoreClient, 'call'>): LocationAccess => ({
  ...browserLocation,
  async fix(timeoutMs) {
    const found = await browserLocation.fix(timeoutMs);
    if (found !== null) await client.call('device.place', found);
    return found;
  },
});

/** A picture on screen as a question to Tanya AI carries it: base64, made smaller where it must be. */
export function pictureBase64(uri: string): Promise<string> {
  const comma = uri.indexOf(',');
  const kept = uri.startsWith('data:image/jpeg') ? uri.slice(comma + 1) : null;
  return kept !== null && (kept.length / 4) * 3 <= ASK_PHOTO_MAX_BYTES
    ? Promise.resolve(kept)
    : smallPicture(uri, ASK_PHOTO_MAX_BYTES);
}

export const pickSpreadsheet: NonNullable<InventoryRuntime['pickSpreadsheet']> = async () => {
  const file = await pickLocalFile('.xlsx,.xlsm,.xls,.csv,text/csv');
  return file === null
    ? null
    : { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) };
};

/** A picture from the phone's gallery, or taken now with its own camera app, facing the person. */
export function pickFace(from: 'camera' | 'gallery'): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    if (from === 'camera') input.setAttribute('capture', 'user');
    input.addEventListener('change', () => resolve(input.files?.[0] ?? null));
    input.addEventListener('cancel', () => resolve(null));
    input.click();
  });
}
