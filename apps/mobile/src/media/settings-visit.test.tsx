// The way to the phone's settings and back: only a visit asks again, since the system's own
// permission question sends the app away and back too.
import { act } from 'react';
import { AppState, Linking } from 'react-native';
import { afterEach, expect, test, vi } from 'vitest';

import { render, type RenderResult } from '../../../../packages/ui/test/render.js';

import { useSettingsVisit } from './settings-visit.js';

let mounted: RenderResult | null = null;
afterEach(() => {
  mounted?.unmount();
  mounted = null;
  vi.restoreAllMocks();
});

test('what was asked for is asked again once the person is back from the settings', () => {
  let goes: (state: 'active' | 'background') => void = () => undefined;
  vi.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    goes = listener as typeof goes;
    return { remove: () => undefined } as ReturnType<typeof AppState.addEventListener>;
  });
  const settings = vi.fn(() => Promise.resolve());
  Object.assign(Linking, { openSettings: settings });
  const again = vi.fn();
  let visit: () => void = () => undefined;
  function Asks(): null {
    visit = useSettingsVisit(again);
    return null;
  }
  mounted = render(<Asks />);
  act(() => goes('background'));
  act(() => goes('active'));
  expect(again).not.toHaveBeenCalled();

  act(() => visit());
  expect(settings).toHaveBeenCalledTimes(1);
  act(() => goes('background'));
  act(() => goes('active'));
  act(() => goes('active'));
  expect(again).toHaveBeenCalledTimes(1);
});
