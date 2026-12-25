// A double tap on a step's main button must not also press the next screen's, which stands in the
// same spot; a button that appears by itself, or anywhere else, listens at once.
import { act } from 'react';
import { Text } from 'react-native';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { Button } from '../src/components/Button.js';
import { FRESH_HOLD_MS } from '../src/fresh-action.js';
import { AppShell } from '../src/shell/AppShell.js';
import { render } from './render.js';

// Each test starts long after the last one's taps.
let clock = 1_800_000_000_000;
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime((clock += 100_000));
});
afterEach(() => {
  vi.useRealTimers();
});

function shell(label: string, onPress: () => void, scrollKey = 'a') {
  return (
    <AppShell
      title="t"
      syncChip={null}
      avatar={null}
      scrollKey={scrollKey}
      bottomAction={<Button label={label} onPress={onPress} testID="main" />}
    >
      <Text>b</Text>
    </AppShell>
  );
}

type Rendered = ReturnType<typeof render>;
const tap = (r: Rendered): void => {
  const press = r.get('main').props['onPress'] as ((event: unknown) => void) | undefined;
  act(() => press?.({ nativeEvent: {} }));
};

test('the second tap of a double tap does not answer the next screen', () => {
  const first = vi.fn();
  const second = vi.fn();
  const r = render(shell('Serahkan HP', first));
  tap(r);
  expect(first).toHaveBeenCalledTimes(1);
  r.rerender(shell('Cetak slip', second));
  tap(r);
  expect(second).not.toHaveBeenCalled();
  act(() => void vi.advanceTimersByTime(FRESH_HOLD_MS));
  tap(r);
  expect(second).toHaveBeenCalledTimes(1);
});

test('nor the next step under the same button', () => {
  const next = vi.fn();
  const r = render(shell('Lanjut', next, 'one'));
  tap(r);
  r.rerender(shell('Lanjut', next, 'two'));
  tap(r);
  expect(next).toHaveBeenCalledTimes(1);
});

test('a button that changes by itself listens at once', () => {
  const pay = vi.fn();
  const r = render(shell('Terima Rp 1', pay));
  r.rerender(shell('Terima Rp 2', pay));
  tap(r);
  expect(pay).toHaveBeenCalledTimes(1);
});
