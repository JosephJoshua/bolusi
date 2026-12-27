/** A page opened again goes to where it was left while its content comes in, and never moves under a finger. */
import { act } from 'react';
import { ScrollView } from 'react-native';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { AppShell } from '../src/shell/AppShell.js';
import { KEPT_SCROLL_MS } from '../src/shell/kept-scroll.js';
import { scrollCalls } from './doubles/react-native.js';
import { render } from './render.js';

beforeEach(() => {
  vi.useFakeTimers();
  scrollCalls.length = 0;
});
afterEach(() => {
  vi.useRealTimers();
});

/** A page left at 600, 400 tall, its content at first too short to reach it. */
function opened() {
  const keep = vi.fn();
  const r = render(
    <AppShell
      title="Beranda"
      syncChip={null}
      avatar={null}
      scrollable
      pageScroll={{ offset: () => 600, keep }}
    >
      {null}
    </AppShell>,
  );
  const scroller = () => r.container.queryAll((node) => node.type === ScrollView.displayName)[0]!;
  const tell = (handler: string, ...args: unknown[]) =>
    act(() => (scroller().props[handler] as (...args: unknown[]) => void)(...args));
  tell('onLayout', { nativeEvent: { layout: { x: 0, y: 0, width: 360, height: 400 } } });
  const grow = (height: number) => tell('onContentSizeChange', 360, height);
  const scrolled = (y: number) => tell('onScroll', { nativeEvent: { contentOffset: { x: 0, y } } });
  grow(700);
  scrolled(300);
  return { keep, grow, scrolled, touch: () => tell('onTouchStart', {}) };
}

test('the page follows its content down to where it was left, then keeps its own place', () => {
  const page = opened();
  expect(scrollCalls).toEqual([{ y: 300 }]);
  // Too short still: where the page stands is not where it was left.
  expect(page.keep).not.toHaveBeenCalled();
  page.grow(1200);
  expect(scrollCalls.at(-1)).toEqual({ y: 600 });
  page.scrolled(640);
  expect(page.keep).toHaveBeenLastCalledWith(640);
  page.grow(2000);
  expect(scrollCalls).toHaveLength(2);
});

test('a finger on the page ends that: content that comes in later moves nothing', () => {
  const page = opened();
  page.touch();
  page.scrolled(120);
  expect(page.keep).toHaveBeenLastCalledWith(120);
  page.grow(1200);
  expect(scrollCalls).toHaveLength(1);
});

test('so does a while on the page', () => {
  const page = opened();
  act(() => void vi.advanceTimersByTime(KEPT_SCROLL_MS));
  page.grow(1200);
  expect(scrollCalls).toHaveLength(1);
});
