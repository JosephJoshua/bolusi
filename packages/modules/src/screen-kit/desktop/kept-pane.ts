import { useEffect, type RefObject } from 'react';

import { useScrollLeftAs } from '../left-as.js';

/** How long after a page opens it still goes to where it was left. */
const KEPT_PANE_MS = 5_000;
/** What tells that the person moves the page themselves. */
const HANDS = ['wheel', 'pointerdown', 'keydown', 'touchstart'] as const;

/**
 * A PC page's scrolling area, opened again where it was left. `ready`: its content is drawn, so it
 * can be scrolled there. What is still to come (charts under the cards) may leave it too short at
 * first: the page then follows its content down until the place is reached, the person moves it or a
 * while has passed, and only from then on is its own place kept.
 */
export function useKeptPane(ref: RefObject<HTMLElement | null>, key: string, ready: boolean): void {
  const { offset, keep } = useScrollLeftAs(key);
  useEffect(() => {
    const pane = ref.current;
    if (!ready || pane === null) return undefined;
    let goal: number | null = offset() > 0 ? offset() : null;
    // What still comes in above the place would otherwise push the page past it.
    if (goal !== null) pane.style.overflowAnchor = 'none';
    const follow = (): void => {
      if (goal === null) return;
      pane.scrollTop = goal;
      if (pane.scrollHeight - pane.clientHeight >= goal) settle();
    };
    const content = new ResizeObserver(follow);
    const settle = (): void => {
      goal = null;
      content.disconnect();
    };
    const onScroll = (): void => {
      if (goal === null) keep(pane.scrollTop);
    };
    const timer = setTimeout(settle, KEPT_PANE_MS);
    if (goal !== null) {
      for (const child of pane.children) content.observe(child);
      follow();
    }
    pane.addEventListener('scroll', onScroll, { passive: true });
    for (const hand of HANDS) pane.addEventListener(hand, settle, { passive: true });
    return () => {
      clearTimeout(timer);
      settle();
      pane.removeEventListener('scroll', onScroll);
      for (const hand of HANDS) pane.removeEventListener(hand, settle);
    };
  }, [ref, ready, offset, keep]);
}
