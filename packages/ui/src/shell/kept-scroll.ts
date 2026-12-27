/**
 * A page opened again where it was scrolled to. Its content comes in after it opens (a query, the
 * server), so the page follows it down until the place is reached. A finger on it ends that, and so
 * does a while on the page: something that comes in later never moves what the person is reading.
 */
import { useCallback, useEffect, useRef, type RefObject } from 'react';
import type { NativeScrollEvent, NativeSyntheticEvent, ScrollView } from 'react-native';

export interface PageScroll {
  /** Where it was left; 0 for the top. */
  readonly offset: () => number;
  readonly keep: (offset: number) => void;
}

/** How long after a page opens it still goes to where it was left. */
export const KEPT_SCROLL_MS = 5_000;

export function useKeptScroll(
  kept: PageScroll | undefined,
  scroller: RefObject<ScrollView | null>,
): {
  readonly onContentSizeChange: (width: number, height: number) => void;
  readonly onViewport: (height: number) => void;
  readonly onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
  /** The person took hold of the page: it stays where they put it. */
  readonly onTouch: () => void;
} {
  const goal = useRef<number | null>(null);
  const started = useRef(false);
  if (!started.current) {
    started.current = true;
    const left = kept?.offset() ?? 0;
    goal.current = left > 0 ? left : null;
  }
  const onTouch = useCallback(() => {
    goal.current = null;
  }, []);
  useEffect(() => {
    const timer = setTimeout(onTouch, KEPT_SCROLL_MS);
    return () => clearTimeout(timer);
  }, [onTouch]);
  const size = useRef({ viewport: 0, content: 0 });
  const follow = useCallback((): void => {
    const { viewport, content } = size.current;
    if (goal.current === null || viewport === 0 || content <= viewport) return;
    const reach = content - viewport;
    scroller.current?.scrollTo({ y: Math.min(goal.current, reach), animated: false });
    if (reach >= goal.current) goal.current = null;
  }, [scroller]);
  return {
    onContentSizeChange: useCallback(
      (_width, height) => {
        size.current.content = height;
        follow();
      },
      [follow],
    ),
    onViewport: useCallback(
      (height) => {
        size.current.viewport = height;
        follow();
      },
      [follow],
    ),
    onScroll: useCallback(
      (event) => {
        if (goal.current === null) kept?.keep(event.nativeEvent.contentOffset.y);
      },
      [kept],
    ),
    onTouch,
  };
}
