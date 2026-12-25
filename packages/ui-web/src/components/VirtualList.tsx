// A long list of rows of differing height that renders only what is on screen, so thousands of
// rows (a store's every part on a count sheet) scroll as fast as ten. The list is its own scroll
// area and fills its parent; `stickyTop` draws a band pinned over the rows, such as the title of
// the group the first visible row belongs to.
import { useVirtualizer } from '@tanstack/react-virtual';
import { useImperativeHandle, useRef, type ReactNode, type Ref } from 'react';

export interface VirtualListHandle {
  /** Bring a row into view, no further than needed or to the middle; it renders on the next frame. */
  scrollToIndex(index: number, align?: 'auto' | 'center'): void;
}

export function VirtualList<T>({
  items,
  getKey,
  estimateSize,
  renderItem,
  stickyTop,
  handleRef,
  className,
  testId,
}: {
  readonly items: readonly T[];
  readonly getKey: (item: T, index: number) => string;
  /** A guess at a row's height in px; rows are measured once drawn. */
  readonly estimateSize: (item: T, index: number) => number;
  readonly renderItem: (item: T, index: number) => ReactNode;
  /** Pinned at the top while scrolling, given the first row on screen; null draws nothing. */
  readonly stickyTop?: ((firstIndex: number) => ReactNode) | undefined;
  readonly handleRef?: Ref<VirtualListHandle> | undefined;
  /** Padding and such for the scroll area. */
  readonly className?: string | undefined;
  readonly testId?: string | undefined;
}): React.JSX.Element {
  const scrollRef = useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (index) => estimateSize(items[index] as T, index),
    getItemKey: (index) => getKey(items[index] as T, index),
    overscan: 6,
  });
  useImperativeHandle(
    handleRef,
    () => ({
      scrollToIndex: (index, align = 'auto') => virtualizer.scrollToIndex(index, { align }),
    }),
    [virtualizer],
  );
  const rows = virtualizer.getVirtualItems();
  const scrollTop = virtualizer.scrollOffset ?? 0;
  // The first row whose bottom is below the top edge: what the reader is looking at.
  const first = rows.find((row) => row.end > scrollTop)?.index ?? 0;
  const top = stickyTop?.(first) ?? null;

  return (
    <div
      ref={scrollRef}
      className={`min-h-0 flex-1 overflow-y-auto ${className ?? ''}`}
      data-testid={testId}
    >
      {/* No height of its own: the band lies over the rows rather than pushing them down. */}
      {top === null ? null : (
        <div className="sticky top-0 z-[1] h-0">
          <div className="absolute inset-x-0 top-0">{top}</div>
        </div>
      )}
      <div className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
        {rows.map((row) => (
          <div
            key={row.key}
            data-index={row.index}
            ref={virtualizer.measureElement}
            className="absolute left-0 top-0 w-full"
            style={{ transform: `translateY(${String(row.start)}px)` }}
          >
            {renderItem(items[row.index] as T, row.index)}
          </div>
        ))}
      </div>
    </div>
  );
}
