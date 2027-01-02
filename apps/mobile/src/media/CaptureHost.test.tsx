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
  openStill: () => Promise.reject(new Error('not used')),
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
