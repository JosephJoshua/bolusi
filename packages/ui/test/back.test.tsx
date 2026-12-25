// Android's back does what the way out in front does: the top sheet closes, else the header arrow.
import { act } from 'react';
import { Text } from 'react-native';
import { describe, expect, test, vi } from 'vitest';

import { pressBack, Shown, TAP_GUARD_MS, TapGuard } from '../src/back.js';
import { ConfirmSheet } from '../src/components/ConfirmSheet.js';
import { Sheet } from '../src/components/Sheet.js';
import { ListDetail } from '../src/layout.js';
import { AppShell } from '../src/shell/AppShell.js';
import { render } from './render.js';

const page = (onBack: (() => void) | undefined, overlay?: React.ReactNode): React.JSX.Element => (
  <AppShell title="t" syncChip={null} avatar={null} onBack={onBack} overlay={overlay}>
    <Text>b</Text>
  </AppShell>
);

describe('back', () => {
  test('presses the header arrow of the screen in front, and nothing once it is gone', () => {
    const onBack = vi.fn();
    const screen = render(page(onBack));
    expect(pressBack()).toBe(true);
    expect(onBack).toHaveBeenCalledTimes(1);
    screen.unmount();
    expect(pressBack()).toBe(false);
  });

  test('is left to the app on a screen without an arrow', () => {
    const screen = render(page(undefined));
    expect(pressBack()).toBe(false);
    screen.unmount();
  });

  test('closes the sheet, not the page beneath; a question over a sheet goes first', () => {
    const onBack = vi.fn();
    const onClose = vi.fn();
    const onCancel = vi.fn();
    const sheet = (
      <Sheet title="s" closeLabel="x" onClose={onClose}>
        <Text>c</Text>
      </Sheet>
    );
    const question = (
      <ConfirmSheet
        title="q"
        confirmLabel="y"
        cancelLabel="n"
        onConfirm={vi.fn()}
        onCancel={onCancel}
      />
    );
    const screen = render(page(onBack, sheet));
    expect(pressBack()).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);

    screen.rerender(
      page(
        onBack,
        <>
          {sheet}
          {question}
        </>,
      ),
    );
    expect(pressBack()).toBe(true);
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onBack).not.toHaveBeenCalled();
    screen.unmount();
  });

  test('beside its list, a record closes; the list keeps its own arrow for a press', () => {
    const list = vi.fn();
    const record = vi.fn();
    const screen = render(
      <ListDetail split list={page(list)} detail={page(record)} testID="x.split" />,
    );
    expect(pressBack()).toBe(true);
    expect(record).toHaveBeenCalledTimes(1);
    screen.rerender(
      <ListDetail split list={page(list)} detail={page(undefined)} testID="x.split" />,
    );
    expect(pressBack()).toBe(false);
    expect(list).not.toHaveBeenCalled();
    screen.unmount();
  });

  test('passes over a place kept mounted out of sight, with its open sheet', () => {
    const hidden = vi.fn();
    const shown = vi.fn();
    const places = (first: boolean): React.JSX.Element => (
      <>
        <Shown when={first}>{page(shown)}</Shown>
        <Shown when={!first}>
          {page(
            hidden,
            <Sheet title="s" closeLabel="x" onClose={hidden}>
              <Text>c</Text>
            </Sheet>,
          )}
        </Shown>
      </>
    );
    const screen = render(places(true));
    expect(pressBack()).toBe(true);
    expect(shown).toHaveBeenCalledTimes(1);
    expect(hidden).not.toHaveBeenCalled();
    screen.rerender(places(false));
    expect(pressBack()).toBe(true);
    expect(hidden).toHaveBeenCalledTimes(1);
    screen.unmount();
  });
});

test('a closed sheet guards what was under it for a moment', () => {
  vi.useFakeTimers();
  const page = (open: boolean) => (
    <>
      {open ? (
        <Sheet title="Lembar" closeLabel="Tutup" onClose={() => undefined}>
          {null}
        </Sheet>
      ) : null}
      <TapGuard />
    </>
  );
  const r = render(page(true));
  expect(r.query('tap-guard')).toBeNull();
  r.rerender(page(false));
  expect(r.query('tap-guard')).not.toBeNull();
  act(() => void vi.advanceTimersByTime(TAP_GUARD_MS));
  expect(r.query('tap-guard')).toBeNull();
  r.unmount();
  vi.useRealTimers();
});
