/** A PC page opened again goes to where it was left while its content comes in, and no further. */
import { LeftAsProvider } from '@bolusi/modules/screen-kit';
import { useKeptPane } from '@bolusi/modules/screen-kit/desktop/kept-pane';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

let resized: (() => void)[] = [];
beforeEach(() => {
  vi.useFakeTimers();
  resized = [];
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private readonly tell: () => void) {}
      observe(): void {
        resized.push(this.tell);
      }
      disconnect(): void {
        resized = resized.filter((tell) => tell !== this.tell);
      }
    },
  );
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

let content = 0;
const HEIGHT = 400;

/** A pane that scrolls no further than its content, as a browser's does. */
function sized(pane: HTMLDivElement | null): void {
  if (pane === null || Object.hasOwn(pane, 'scrollTop')) return;
  let top = 0;
  Object.defineProperties(pane, {
    clientHeight: { get: () => HEIGHT },
    scrollHeight: { get: () => content },
    scrollTop: {
      get: () => top,
      set: (to: number) => {
        top = Math.max(0, Math.min(to, content - HEIGHT));
      },
    },
  });
}

function Pane() {
  const ref = useRef<HTMLDivElement | null>(null);
  useKeptPane(ref, 'page', true);
  return (
    <div
      data-testid="pane"
      ref={(pane) => {
        sized(pane);
        ref.current = pane;
      }}
    >
      <div />
    </div>
  );
}

const App = ({ open }: { open: boolean }) => (
  <LeftAsProvider personId="p">{open ? <Pane /> : null}</LeftAsProvider>
);
const pane = () => screen.getByTestId('pane');
const scrollTo = (top: number) => {
  pane().scrollTop = top;
  fireEvent.scroll(pane());
};
const grow = (height: number) => {
  content = height;
  act(() => resized.forEach((tell) => tell()));
};

/** Left at 900, then opened again with only its first cards in. */
function openedAgain() {
  content = 2000;
  const view = render(<App open />);
  scrollTo(900);
  view.rerender(<App open={false} />);
  content = 700;
  view.rerender(<App open />);
  fireEvent.scroll(pane());
  expect(pane().scrollTop).toBe(300);
  return view;
}

it('follows the content that comes in down to where the page was left', () => {
  const view = openedAgain();
  // Closed before it got there: where it was left still stands.
  view.rerender(<App open={false} />);
  view.rerender(<App open />);
  grow(2000);
  expect(pane().scrollTop).toBe(900);
  scrollTo(500);
  grow(2500);
  expect(pane().scrollTop).toBe(500);
});

it.each(['wheel', 'pointerDown', 'keyDown', 'touchStart'] as const)(
  'moves nothing after the person took hold of the page (%s)',
  (hand) => {
    openedAgain();
    fireEvent[hand](pane());
    grow(2000);
    expect(pane().scrollTop).toBe(300);
  },
);

it('moves nothing once a while has passed', () => {
  openedAgain();
  act(() => void vi.advanceTimersByTime(5_000));
  grow(2000);
  expect(pane().scrollTop).toBe(300);
});
