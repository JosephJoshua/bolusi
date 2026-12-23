// The code scanner's host and screen: the first code read (and accepted) ends the scan with that
// code, back ends it with null, a declined camera says so, and a build without a camera offers no scan at all.
// A scan that takes its code from printed text reads the text in view on "Baca tulisan".
import { act, useEffect } from 'react';
import { View } from 'react-native';
import { afterEach, describe, expect, test } from 'vitest';

import { fire, render, textsIn, type RenderResult } from '../../../../packages/ui/test/render.js';

import { __emitAppState, __linkingCalls } from '../../test/doubles/react-native.js';

import { useScanHost, type ScanHost, type ScanPlatform, type TextReader } from './ScanHost.js';
import { ScanScreen } from './ScanScreen.js';

let mounted: RenderResult | null = null;
afterEach(() => {
  mounted?.unmount();
  mounted = null;
});

/**
 * A camera that reads whatever the test hands `read`; with `lines`, a build that reads printed text,
 * each still reading the next of them (an Error read fails).
 */
function fakeCamera(granted = true, lines?: (readonly string[] | Error)[]) {
  let read: ((code: string) => void) | null = null;
  let stills = 0;
  const reader: TextReader = () => {
    stills += 1;
    const next = lines?.shift() ?? [];
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
  };
  let allowed = granted;
  const platform: ScanPlatform = {
    ensurePermission: () => Promise.resolve(allowed),
    renderScanner: (onCode, publishReader) => {
      read = onCode;
      return (
        <FakeScanner publish={lines === undefined ? undefined : () => publishReader(reader)} />
      );
    },
  };
  return {
    platform,
    read: (code: string) => act(() => read?.(code)),
    stills: () => stills,
    allow: () => (allowed = true),
  };
}

/** The camera becomes ready after it mounts, as a real one does. */
function FakeScanner({
  publish,
}: {
  readonly publish: (() => void) | undefined;
}): React.JSX.Element {
  useEffect(() => publish?.(), [publish]);
  return <View testID="fake-scanner" />;
}

function mount(platform: ScanPlatform | null): { readonly host: () => ScanHost } {
  let latest: ScanHost | null = null;
  function Probe(): React.JSX.Element | null {
    const host = useScanHost(platform);
    latest = host;
    return host.surface === null ? null : (
      <ScanScreen
        state={host.surface.state}
        hint={host.surface.hint}
        preview={host.surface.preview}
        syncChip={null}
        avatar={null}
        onBack={host.surface.onBack}
        onRetry={host.surface.onRetry}
        onTyped={host.surface.onTyped}
        refused={host.surface.refused}
        digits={host.surface.digits}
        readText={host.surface.readText}
        readTextLabel={host.surface.readTextLabel}
        reading={host.surface.reading}
        textMissing={host.surface.textMissing}
      />
    );
  }
  mounted = render(<Probe />);
  return { host: () => latest! };
}

/** Let the permission answer land. */
const settle = () => act(() => Promise.resolve());

describe('the code scanner', () => {
  test('resolves the first code read and closes', async () => {
    const camera = fakeCamera();
    const { host } = mount(camera.platform);
    let result: string | null | undefined;
    await act(async () => {
      void host().scanCode!().then((code) => (result = code));
    });
    await settle();
    expect(mounted!.query('scan-viewfinder')).not.toBeNull();
    camera.read(' 8991234567890 ');
    camera.read('another frame');
    await settle();
    expect(result).toBe('8991234567890');
    expect(mounted!.query('scan-screen')).toBeNull();
  });

  test('a screen asking for one kind of code passes the others over and says what to aim at', async () => {
    const camera = fakeCamera();
    const { host } = mount(camera.platform);
    let result: string | null | undefined;
    await act(async () => {
      void host().scanCode!({
        accept: (code) => code.startsWith('35'),
        hint: 'Aim at the IMEI',
      }).then((code) => (result = code));
    });
    await settle();
    expect(mounted!.get('scan-hint').props['children']).toBe('Aim at the IMEI');
    camera.read('8991234567890');
    await settle();
    expect(result).toBeUndefined();
    expect(mounted!.query('scan-viewfinder')).not.toBeNull();
    camera.read('356789104455660');
    await settle();
    expect(result).toBe('356789104455660');
    // The next scan asks for nothing in particular: any code ends it, under the scanner's own line.
    await act(async () => {
      void host().scanCode!().then((code) => (result = code));
    });
    await settle();
    expect(mounted!.get('scan-hint').props['children']).not.toBe('Aim at the IMEI');
    camera.read('8991234567890');
    await settle();
    expect(result).toBe('8991234567890');
  });

  test('a camera not allowed offers the phone settings, and opens once allowed there', async () => {
    const camera = fakeCamera(false);
    const { host } = mount(camera.platform);
    await act(async () => {
      void host().scanCode!();
    });
    await settle();
    // The OS prompt closing also makes the app active: that alone asks nothing again.
    camera.allow();
    await act(async () => __emitAppState('active'));
    expect(mounted!.query('scan-unauthorized')).not.toBeNull();
    const before = __linkingCalls.length;
    act(() => void fire(mounted!.get('scan-unauthorized.action'), 'onPress'));
    expect(__linkingCalls.slice(before)).toEqual(['openSettings']);
    await act(async () => __emitAppState('active'));
    await settle();
    expect(mounted!.query('scan-unauthorized')).toBeNull();
    expect(mounted!.query('scan-viewfinder')).not.toBeNull();
  });

  test('back ends it with nothing read', async () => {
    const camera = fakeCamera();
    const { host } = mount(camera.platform);
    let result: string | null | undefined;
    await act(async () => {
      void host().scanCode!().then((code) => (result = code));
    });
    await settle();
    fire(mounted!.get('scan-screen.back'), 'onPress');
    await settle();
    expect(result).toBeNull();
    expect(mounted!.query('scan-screen')).toBeNull();
  });

  test('a declined camera says so instead of a dead viewfinder', async () => {
    const camera = fakeCamera(false);
    const { host } = mount(camera.platform);
    await act(async () => {
      void host().scanCode!();
    });
    await settle();
    expect(mounted!.query('scan-unauthorized')).not.toBeNull();
    expect(mounted!.query('scan-viewfinder')).toBeNull();
  });

  test('without a camera the screens get no scan to offer', () => {
    const { host } = mount(null);
    expect(host().scanCode).toBeUndefined();
  });

  test('a code typed by hand ends the scan, unless the screen takes no such code', async () => {
    const camera = fakeCamera();
    const { host } = mount(camera.platform);
    let result: string | null | undefined;
    await act(async () => {
      void host().scanCode!({
        accept: (code) => code.startsWith('35'),
        refused: 'Not an IMEI',
        digits: true,
      }).then((code) => (result = code));
    });
    await settle();
    act(() => fire(mounted!.get('scan-typed.field'), 'onChangeText', '8991234'));
    act(() => fire(mounted!.get('scan-use-typed'), 'onPress'));
    expect(textsIn(mounted!.get('scan-typed.error')).join(' ')).toContain('Not an IMEI');
    expect(result).toBeUndefined();
    act(() => fire(mounted!.get('scan-typed.field'), 'onChangeText', ' 356789012345678 '));
    act(() => fire(mounted!.get('scan-use-typed'), 'onPress'));
    await settle();
    expect(result).toBe('356789012345678');
    expect(mounted!.query('scan-screen')).toBeNull();
  });

  test('a scan taking its code from printed text reads the text in view on request', async () => {
    const camera = fakeCamera(true, [
      ['Galaxy A15', 'S/N R58M12ABCDE'],
      new Error('camera busy'),
      ['IMEI 1: 356789104455660', 'IMEI 2: 351234567890124'],
    ]);
    const { host } = mount(camera.platform);
    let result: string | null | undefined;
    await act(async () => {
      void host().scanCode!({
        accept: (code) => code.startsWith('35'),
        fromText: {
          pick: (lines) => lines.join(' ').match(/35\d{13}/)?.[0],
          label: 'Read the IMEI',
          missing: 'No IMEI read',
        },
      }).then((code) => (result = code));
    });
    await settle();
    // Text with no code says what to do and the camera keeps looking.
    await act(async () => fire(mounted!.get('scan-read-text'), 'onPress'));
    await settle();
    expect(textsIn(mounted!.get('scan-text-missing')).join(' ')).toContain('No IMEI read');
    expect(result).toBeUndefined();
    // A still that fails to read says the same, rather than spin.
    await act(async () => fire(mounted!.get('scan-read-text'), 'onPress'));
    await settle();
    expect(mounted!.query('scan-text-missing')).not.toBeNull();
    // The first code in the text ends the scan.
    await act(async () => fire(mounted!.get('scan-read-text'), 'onPress'));
    await settle();
    expect(result).toBe('356789104455660');
    expect(camera.stills()).toBe(3);
    expect(mounted!.query('scan-screen')).toBeNull();
  });

  test('a scan for codes only, or a build that cannot read text, offers no text reading', async () => {
    const reads = fakeCamera(true, [['356789104455660']]);
    const first = mount(reads.platform);
    await act(async () => {
      void first.host().scanCode!();
    });
    await settle();
    expect(mounted!.query('scan-viewfinder')).not.toBeNull();
    expect(mounted!.query('scan-read-text')).toBeNull();
    mounted!.unmount();

    const codesOnly = fakeCamera();
    const second = mount(codesOnly.platform);
    await act(async () => {
      void second.host().scanCode!({
        fromText: { pick: (lines) => lines[0], label: 'Read', missing: 'No code read' },
      });
    });
    await settle();
    expect(mounted!.query('scan-viewfinder')).not.toBeNull();
    expect(mounted!.query('scan-read-text')).toBeNull();
  });

  test('a double tap takes one still, and a read still running after back leaves the next scan alone', async () => {
    let finish: ((lines: readonly string[]) => void) | null = null;
    let stills = 0;
    const reader: TextReader = () => {
      stills += 1;
      return new Promise((resolve) => (finish = resolve));
    };
    const platform: ScanPlatform = {
      ensurePermission: () => Promise.resolve(true),
      renderScanner: (_onCode, publishReader) => (
        <FakeScanner publish={() => publishReader(reader)} />
      ),
    };
    const { host } = mount(platform);
    const fromText = {
      pick: (lines: readonly string[]) => lines[0],
      label: 'Read',
      missing: 'None',
    };
    let first: string | null | undefined;
    await act(async () => {
      void host().scanCode!({ fromText }).then((code) => (first = code));
    });
    await settle();
    act(() => {
      fire(mounted!.get('scan-read-text'), 'onPress');
      fire(mounted!.get('scan-read-text'), 'onPress');
    });
    expect(stills).toBe(1);
    fire(mounted!.get('scan-screen.back'), 'onPress');
    await settle();
    expect(first).toBeNull();
    let second: string | null | undefined;
    await act(async () => {
      void host().scanCode!({ fromText }).then((code) => (second = code));
    });
    await settle();
    // The first scan's still finishes now: the open scan neither ends nor shows a miss.
    await act(async () => finish?.(['356789104455660']));
    await settle();
    expect(second).toBeUndefined();
    expect(mounted!.query('scan-text-missing')).toBeNull();
    expect(mounted!.query('scan-viewfinder')).not.toBeNull();
  });
});
