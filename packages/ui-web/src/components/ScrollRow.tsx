// Chips or short actions on one line: what does not fit scrolls sideways (the mouse wheel scrolls it
// too), and an edge with more behind it fades.
import { clsx } from 'clsx';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

export function ScrollRow({
  className,
  testId,
  children,
}: {
  /** The room around the line's content, such as its gutters. */
  readonly className?: string | undefined;
  readonly testId?: string | undefined;
  readonly children: ReactNode;
}): React.JSX.Element {
  const row = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState({ start: false, end: false });
  const updateEdges = useCallback((): void => {
    const el = row.current;
    if (el === null) return;
    const start = el.scrollLeft > 1;
    const end = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    setMore((last) => (last.start === start && last.end === end ? last : { start, end }));
  }, []);
  useLayoutEffect(updateEdges);
  useEffect(() => {
    const el = row.current;
    if (el === null) return;
    const observer = new ResizeObserver(updateEdges);
    observer.observe(el);
    const onWheel = (event: WheelEvent): void => {
      if (el.scrollWidth <= el.clientWidth || Math.abs(event.deltaX) > Math.abs(event.deltaY))
        return;
      event.preventDefault();
      el.scrollLeft += event.deltaY;
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      observer.disconnect();
      el.removeEventListener('wheel', onWheel);
    };
  }, [updateEdges]);
  return (
    <div className="relative min-w-0 shrink-0">
      <div
        ref={row}
        onScroll={updateEdges}
        data-scroll-x="row"
        data-testid={testId}
        className={clsx(
          'flex min-w-0 gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
          className,
        )}
      >
        {children}
      </div>
      {(['start', 'end'] as const).map((side) =>
        more[side] ? (
          <span
            key={side}
            aria-hidden
            className={clsx(
              'pointer-events-none absolute inset-y-0 w-8',
              side === 'start' ? 'left-0' : 'right-0',
            )}
            style={{
              background: `linear-gradient(to ${side === 'start' ? 'left' : 'right'}, transparent, var(--b-surface))`,
            }}
          />
        ) : null,
      )}
    </div>
  );
}
