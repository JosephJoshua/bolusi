/**
 * THE `expo-camera` BINDING for the in-app capture surface (06-media-pipeline §2.1; task 130).
 *
 * The one file in the app that imports `expo-camera`, for the same reason `native.ts` is the one that
 * imports `expo-file-system`: `CameraView` is a native view that cannot mount under Node, so
 * everything above it names only `CapturePlatform` and stays testable. Kept out of `index.ts` because
 * that file is deliberately JSX-free (it calls `Root(...)` rather than rendering it).
 *
 * ── `createExpoCameraCapture` FINALLY HAS A CALLER ──────────────────────────────────────────────
 * Task 18 wrote it, pinned 06 §2.2 step 1's four options in it, documented why each is explicit —
 * and nothing in shipping source ever called it. It was the capture pipeline's own instance of the
 * "sound implementation, zero callers" class (CLAUDE.md §2.11), one layer below the seam this task
 * is here to close. This is its call site; nothing here re-specifies those options.
 *
 * ── WHY THE PORT IS PUBLISHED FROM `onCameraReady`, NOT FROM THE REF CALLBACK ───────────────────
 * The SDK states the precondition for `takePictureAsync` in one sentence: "Make sure to wait for the
 * `onCameraReady` callback before calling this method" (expo-camera SDK 57 docs, retrieved
 * 2026-07-23; the prop exists at `node_modules/expo-camera/build/Camera.types.d.ts:431` and the
 * method at `build/CameraView.d.ts:99`). The ref lands well before the camera is ready, so
 * publishing there would put the host in `ready` — the ONLY state that renders the shutter
 * (`CaptureScreen.tsx:204`) — while the SDK's own precondition was still unmet. Publishing from
 * `onCameraReady` makes that precondition the same event that unlocks the button.
 *
 * WHAT THE DOCS DO **NOT** SAY, recorded because an earlier draft of this comment said it: they do
 * not state that an unready preview throws. The throw they name is a different case — "Avoid calling
 * this method while the preview is PAUSED. On Android, this will throw an error." This file never
 * pauses the preview, so that note does not apply here, and merging the two sentences would have
 * been a fabricated platform rule sitting next to a real one.
 */
import type { PrintedLinesReader } from '@bolusi/device/media/ktp-reader';
import { requireOptionalNativeModule } from 'expo';
import { Camera, CameraView } from 'expo-camera';
import { File } from 'expo-file-system';
import { Image } from 'expo-image';
import { useEffect, useRef } from 'react';
import { Platform, StyleSheet } from 'react-native';

import { createExpoCameraCapture, type CameraCapturePort } from '@bolusi/device/media/capture';
import type { CapturePlatform } from './CaptureHost.js';
import type { ScanPlatform, TextReader } from './ScanHost.js';
import { openExpoPaper } from './native-paper.js';
import type { PermissionPort } from '../push/permission.js';

/**
 * The still size asked of the camera on Android. Without it CameraX takes the HIGHEST size the
 * sensor offers (12 MP and up), which expo-camera then decodes into a full bitmap only for the
 * pipeline to shrink it to a 1600 px long edge (06 §2.2): about 50 MB of pixels for nothing on a
 * 2 GB phone. Asking for 2048x1536 gets the closest size at or below it (else the next one up), so
 * the photo still covers the 1600 px edge. The emulator also returned black stills at its highest
 * size while its own camera app saved real ones (October 2026), so this is the first thing to
 * check there. iOS takes named presets for this prop, so it keeps its default.
 */
const CAPTURE_SIZE = Platform.OS === 'android' ? { pictureSize: '2048x1536' } : {};

/**
 * The live viewfinder, publishing its capture port the moment the SDK says it is safe to shoot.
 *
 * ON AN ANDROID EMULATOR EVERY PHOTO IS BLACK, BY DESIGN. expo-camera's `takePicture` skips the
 * camera there and returns `generateSimulatorPhoto`: a black frame with a yellow
 * "dd.MM.yy HH:mm:ss" stamp, sized to the view (CameraViewModule.kt `isRunningOnEmulator`). The
 * live preview is real; the still is not. Check photo content on a physical phone.
 */
function CameraPreview({
  publish,
  facing,
  unavailable,
}: {
  readonly publish: (camera: CameraCapturePort | null) => void;
  readonly facing: 'back' | 'front';
  readonly unavailable: (() => void) | undefined;
}): React.JSX.Element {
  const view = useRef<CameraView | null>(null);

  // Unpublish on unmount. Without it the host would keep a port pointing at a torn-down native view,
  // and the next capture would open `ready` (shutter live) against a camera that no longer exists.
  useEffect(() => () => publish(null), [publish]);

  return (
    <CameraView
      ref={(instance) => {
        view.current = instance;
      }}
      style={styles.fill}
      // Evidence photography is rear-camera work (06 §2.1: a technician photographing a handset);
      // "Absen" is a photo of whoever holds the phone.
      facing={facing}
      {...CAPTURE_SIZE}
      onCameraReady={() => {
        const instance = view.current;
        if (instance === null) return;
        publish(createExpoCameraCapture((options) => instance.takePictureAsync(options)));
      }}
      // A mount error means there is no usable camera on this device right now (a phone with no
      // front camera for "Absen"). The host says so, with no shutter, rather than spin for ever.
      onMountError={() => {
        publish(null);
        unavailable?.();
      }}
    />
  );
}

/** The camera permission as the new-phone setup asks it, ahead of the first photo. */
export const expoCameraPermission: PermissionPort = {
  async status() {
    const { granted, canAskAgain } = await Camera.getCameraPermissionsAsync();
    return { granted, canAskAgain };
  },
  async request() {
    await Camera.requestCameraPermissionsAsync();
  },
};

export function createExpoCapturePlatform(): CapturePlatform {
  return {
    async ensurePermission(): Promise<boolean> {
      // `requestCameraPermissionsAsync`, not `getCameraPermissionsAsync`: a first-run device has
      // never been asked, and a read would report `denied` for a permission nobody declined. Both
      // are on the module's public surface (`node_modules/expo-camera/build/index.d.ts:62-67`).
      //
      // The reason `CaptureScreen`'s denied state sends the user to OS settings rather than
      // re-prompting is stated at `CaptureScreen.tsx:33-35` and is NOT re-derived here — this file
      // only has to pick the call that can still succeed on a first run.
      const response = await Camera.requestCameraPermissionsAsync();
      return response.granted;
    },
    renderPreview: (publish, facing = 'back', unavailable) => (
      <CameraPreview publish={publish} facing={facing} unavailable={unavailable} />
    ),
    // `expo-image` per design-system §7 ("required for media thumbnails on 2GB RAM" — it downsamples
    // to layout size). `contain` so the review frame shows the whole photo that was taken: a `cover`
    // crop would hide damage at the edge of the frame, on the one screen whose job is confirming the
    // damage is in frame.
    renderStill: (uri) => <Image source={{ uri }} style={styles.fill} contentFit="contain" />,
    openStill: openExpoPaper,
  };
}

/**
 * The codes a shop meets on parts and goods: retail barcodes (EAN, UPC), the Code 128/39 a
 * supplier's label prints, and QR or Data Matrix codes the shop prints itself.
 */
const SCANNED_CODES = [
  'ean13',
  'ean8',
  'upc_a',
  'upc_e',
  'code128',
  'code39',
  'code93',
  'itf14',
  'codabar',
  'qr',
  'datamatrix',
] as const;

/** The on-device text reader (`modules/text-reader`): ML Kit on Android, Vision on iOS. */
interface TextReaderModule {
  readLines(uri: string): Promise<string[]>;
}

/**
 * Null in a build made before the reader was added (an update can reach one): the scanner then
 * reads codes only and offers no "Baca tulisan".
 */
const textReader = requireOptionalNativeModule<TextReaderModule>('TextReader');

/** The printed lines of a picture on this phone; null in a build without the reader. */
export const readPrintedLines: PrintedLinesReader | null =
  textReader === null ? null : (uri) => textReader.readLines(uri);

/**
 * The scanner's viewfinder. Once the camera can take a still it publishes a text reader: one
 * silent still, read on this device and deleted straight after.
 */
function ScannerPreview({
  onCode,
  publishReader,
}: {
  readonly onCode: (code: string) => void;
  readonly publishReader: (reader: TextReader | null) => void;
}): React.JSX.Element {
  const view = useRef<CameraView | null>(null);
  useEffect(() => () => publishReader(null), [publishReader]);
  return (
    <CameraView
      ref={(instance) => {
        view.current = instance;
      }}
      style={styles.fill}
      facing="back"
      {...CAPTURE_SIZE}
      barcodeScannerSettings={{ barcodeTypes: [...SCANNED_CODES] }}
      onBarcodeScanned={(result) => onCode(result.data)}
      onCameraReady={() => {
        const reader = textReader;
        if (reader === null) return;
        publishReader(async () => {
          const instance = view.current;
          if (instance === null) throw new Error('the camera is closed');
          const still = await instance.takePictureAsync({ quality: 0.8, shutterSound: false });
          try {
            return await reader.readLines(still.uri);
          } finally {
            // A still left behind is only a cache file: failing to delete it must not hide the read.
            try {
              const file = new File(still.uri);
              if (file.exists) file.delete();
            } catch {
              // Nothing to tell the person; the OS clears the cache.
            }
          }
        });
      }}
    />
  );
}

/** The code scanner for the items list and form: the same camera, reading codes instead of photos. */
export function createExpoScanPlatform(): ScanPlatform {
  return {
    async ensurePermission(): Promise<boolean> {
      return (await Camera.requestCameraPermissionsAsync()).granted;
    },
    renderScanner: (onCode, publishReader) => (
      <ScannerPreview onCode={onCode} publishReader={publishReader} />
    ),
  };
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
});
