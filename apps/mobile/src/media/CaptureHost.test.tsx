// The photo capture host: a camera that cannot open (a phone with no front camera for "Absen")
// says so with an error to close, never a viewfinder that spins for ever.
import { act, useEffect } from 'react';
import { View } from 'react-native';
import { afterEach, expect, test } from 'vitest';

import type { CameraCapturePort } from '@bolusi/device/media/capture';
import type { MediaClient } from '@bolusi/device/media/client';

import { render, type RenderResult } from '../../../../packages/ui/test/render.js';

import { useCaptureHost, type CaptureHost, type CapturePlatform } from './CaptureHost.js';

let mounted: RenderResult | null = null;
afterEach(() => {
  mounted?.unmount();
  mounted = null;
});

const IDENTITY = { tenantId: 'tn-1', storeId: 's-1', userId: 'u-1', deviceId: 'd-1' };

function NoCamera({ unavailable }: { readonly unavailable: (() => void) | undefined }) {
  // The native view reports a mount error as soon as it mounts.
  useEffect(() => unavailable?.(), [unavailable]);
  return <View testID="fake-viewfinder" />;
}

const platform: CapturePlatform = {
  ensurePermission: () => Promise.resolve(true),
  renderPreview: (_publish, _facing, unavailable) => <NoCamera unavailable={unavailable} />,
  renderStill: () => <View />,
};
const media = { storageBand: () => 'normal' } as unknown as MediaClient;

test('a camera that cannot open ends in an error, not a spinner', async () => {
  let latest: CaptureHost | null = null;
  function Probe(): React.JSX.Element | null {
    const host = useCaptureHost({ media, platform, identity: IDENTITY });
    latest = host;
    return host.surface === null ? null : <View>{host.surface.preview}</View>;
  }
  mounted = render(<Probe />);
  let result: unknown = 'open';
  void latest!
    .capturePhoto({ title: 'Foto absen masuk', facing: 'front' })
    .then((captured) => (result = captured));
  for (let i = 0; i < 6; i += 1) await act(() => Promise.resolve());
  expect(latest!.surface?.state).toEqual({ kind: 'failed', code: 'CAMERA_UNAVAILABLE' });
  // Closing it is a cancel, as backing out of the camera always is.
  act(() => latest!.surface!.onBack());
  for (let i = 0; i < 3; i += 1) await act(() => Promise.resolve());
  expect(result).toBeNull();
});

test('a photo of oneself can switch to the back camera when the front one does not open', async () => {
  let latest: CaptureHost | null = null;
  const facings: (string | undefined)[] = [];
  const camera = {} as CameraCapturePort;
  function BackOnly({
    facing,
    publish,
    unavailable,
  }: {
    readonly facing: string | undefined;
    readonly publish: (camera: CameraCapturePort | null) => void;
    readonly unavailable: (() => void) | undefined;
  }) {
    useEffect(() => {
      facings.push(facing);
      if (facing === 'back') publish(camera);
      else unavailable?.();
      return () => publish(null);
    }, [facing, publish, unavailable]);
    return <View />;
  }
  const backOnly: CapturePlatform = {
    ...platform,
    renderPreview: (publish, facing, unavailable) => (
      <BackOnly publish={publish} facing={facing} unavailable={unavailable} />
    ),
  };
  function Probe(): React.JSX.Element | null {
    const host = useCaptureHost({ media, platform: backOnly, identity: IDENTITY });
    latest = host;
    const shown = host.surface;
    // As CaptureScreen does: no viewfinder while the permission is asked or after a failure.
    return shown === null || shown.state.kind === 'permission_pending' ? null : (
      <View>{shown.preview}</View>
    );
  }
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 6; i += 1) await act(() => Promise.resolve());
  };
  mounted = render(<Probe />);
  void latest!.capturePhoto({ title: 'Foto absen masuk', facing: 'front' });
  await settle();
  expect(latest!.surface?.state).toEqual({ kind: 'failed', code: 'CAMERA_UNAVAILABLE' });

  act(() => latest!.surface!.onSwitchCamera!());
  await settle();
  expect(latest!.surface?.state).toEqual({ kind: 'ready', band: 'normal' });
  expect(facings).toEqual(['front', 'back']);

  // A photo of a phone is the back camera's work: nothing to switch.
  act(() => latest!.surface!.onBack());
  await settle();
  void latest!.capturePhoto({ title: 'Foto depan' });
  await settle();
  expect(latest!.surface?.onSwitchCamera).toBeUndefined();
});

/** A camera whose shots and a store whose keeping the test lets through one by one. */
function controlled() {
  let shots = 0;
  const keeping: { readonly uri: string; readonly end: (full?: boolean) => Promise<void> }[] = [];
  const discarded: string[] = [];
  let waits: Promise<void> | undefined;
  /** The next pictures come only once what this returns is called. */
  const slow = (): (() => Promise<void>) => {
    let give!: () => void;
    waits = new Promise((ok) => (give = ok));
    return async () => {
      waits = undefined;
      give();
      await settled();
    };
  };
  const port: CameraCapturePort = {
    takePicture: async () => {
      const shot = { uri: `shot-${(shots += 1)}`, width: 4, height: 3 };
      await waits;
      return shot;
    },
  };
  function Camera({ publish }: { readonly publish: (camera: CameraCapturePort | null) => void }) {
    useEffect(() => {
      publish(port);
      return () => publish(null);
    }, [publish]);
    return <View />;
  }
  const camera: CapturePlatform = {
    ...platform,
    renderPreview: (publish) => <Camera publish={publish} />,
    discardStill: (uri) => discarded.push(uri),
  };
  const store = {
    storageBand: () => 'normal',
    capturePhoto: async (_identity: unknown, { takePicture }: CameraCapturePort) => {
      const { uri } = await takePicture();
      return new Promise((resolve) =>
        keeping.push({
          uri,
          end: async (full = false) => {
            resolve(full ? { kind: 'refused_low_storage' } : { kind: 'captured', ref: uri });
            await settled();
          },
        }),
      );
    },
  } as unknown as MediaClient;
  const live: { host: CaptureHost | null } = { host: null };
  function Probe(): React.JSX.Element | null {
    const host = useCaptureHost({ media: store, platform: camera, identity: IDENTITY });
    live.host = host;
    const shown = host.surface;
    return shown === null || shown.state.kind === 'permission_pending' ? null : (
      <View>{shown.preview}</View>
    );
  }
  mounted = render(<Probe />);
  const shoot = async (): Promise<void> => {
    act(() => live.host!.surface!.onShutter());
    await settled();
  };
  return { live, slow, keeping, discarded, shoot };
}
const settled = async (): Promise<void> => {
  for (let i = 0; i < 12; i += 1) await act(() => Promise.resolve());
};
const SHOTS = ['depan', 'belakang', 'kiri'].map((key) => ({ key, title: `Sisi ${key}` }));

test('several photos: the camera goes on at once, each is kept after the one before', async () => {
  const { live, keeping, discarded, shoot } = controlled();
  const kept: Record<string, unknown> = {};
  let closed = false;
  void live
    .host!.capturePhotos(SHOTS, (key, photo) => {
      kept[key] = 'saving';
      photo.then(
        (media) => (kept[key] = media?.mediaRef),
        () => (kept[key] = 'failed'),
      );
    })
    .then(() => (closed = true));
  await settled();
  expect(live.host!.surface).toMatchObject({ title: 'Sisi depan', state: { kind: 'ready' } });
  await shoot();
  // Nothing is kept yet, and the next angle is already asked for.
  expect(kept).toEqual({ depan: 'saving' });
  expect(live.host!.surface).toMatchObject({ title: 'Sisi belakang', state: { kind: 'ready' } });
  await shoot();
  expect(keeping.map(({ uri }) => uri)).toEqual(['shot-1']);

  // The first is taken again before the last: the later take is handed over too.
  act(() => live.host!.surface!.series!.onPick(0));
  await shoot();
  expect(live.host!.surface?.title).toBe('Sisi kiri');
  await shoot();
  expect(closed).toBe(true);
  expect(live.host!.surface).toBeNull();
  for (let at = 0; at < 4; at += 1) await keeping[at]!.end();
  expect(kept).toEqual({ depan: 'shot-3', belakang: 'shot-2', kiri: 'shot-4' });
  expect(discarded).toEqual(['shot-1', 'shot-2', 'shot-3', 'shot-4']);
});

test('several photos: one there is no room for is said at once, and asked for again', async () => {
  const { live, keeping, shoot } = controlled();
  const failed: string[] = [];
  void live.host!.capturePhotos(SHOTS, (key, photo) => {
    photo.catch(() => failed.push(key));
  });
  await settled();
  await shoot();
  await keeping[0]!.end(true);
  expect(failed).toEqual(['depan']);
  expect(live.host!.surface).toMatchObject({
    title: 'Sisi depan',
    state: { kind: 'refused_low_storage' },
  });
});

test('one photo is shown as soon as it is taken, and "use" waits for it to be kept', async () => {
  const { live, keeping, discarded, shoot } = controlled();
  let result: unknown = 'open';
  void live.host!.capturePhoto({ title: 'Nota' }).then((photo) => (result = photo?.mediaRef));
  await settled();
  await shoot();
  expect(live.host!.surface?.state).toEqual({ kind: 'review', previewUri: 'shot-1' });
  act(() => live.host!.surface!.onUsePhoto());
  await settled();
  expect(live.host!.surface?.state).toMatchObject({ kind: 'review', saving: true });
  expect(result).toBe('open');
  await keeping[0]!.end();
  expect(result).toBe('shot-1');
  expect(live.host!.surface).toBeNull();
  expect(discarded).toEqual(['shot-1']);
});

test('a picture stays with the angle and the capture its shutter was pressed for', async () => {
  const { live, slow, keeping, shoot } = controlled();
  const from: string[] = [];
  const taken = (key: string, photo: Promise<unknown>): void => {
    from.push(key);
    photo.catch(() => undefined);
  };
  const first = live.host!.capturePhotos(SHOTS, taken);
  await settled();
  await shoot();
  // The first is refused while the second picture is still on its way: that one stays the second.
  let give = slow();
  await shoot();
  await keeping[0]!.end(true);
  await give();
  expect(from).toEqual(['depan', 'belakang']);
  expect(live.host!.surface?.title).toBe('Sisi kiri');

  // Closed while a picture is on its way: the capture opened next does not get it.
  give = slow();
  await shoot();
  act(() => live.host!.surface!.onBack());
  await first;
  void live.host!.capturePhoto({ title: 'Nota' });
  await settled();
  await give();
  expect(from).toEqual(['depan', 'belakang']);
  expect(live.host!.surface).toMatchObject({ title: 'Nota', state: { kind: 'ready' } });
});
