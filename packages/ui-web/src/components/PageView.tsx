// A photo of a paper page read up close beside a form, such as a supplier's nota beside its lines:
// fitted to the width at first, a click zooms in where it lands and a second click fits it again,
// the buttons step the zoom, and a zoomed page scrolls both ways inside its frame. A marked line
// (the one picked in the form) is banded and brought into view, and a click on a line can pick it.
import { clsx } from 'clsx';
import { ZoomIn, ZoomOut } from 'lucide-react';
import { useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';

import { IconButton } from './IconButton.js';
import { PhotoFace, type PhotoLabels, type PhotoState } from './Photo.js';

const ZOOMS = [1, 1.5, 2, 3] as const;
/**
 * The zoom (of `ZOOMS`) a marked line is shown at: the page's whole width, so the line's numbers at
 * its right end stay in view beside its words.
 */
const MARK_ZOOM = 0;
/** A marked line's band, as a share of the page's height. */
const BAND = 0.034;

export interface PageViewLabels extends PhotoLabels {
  readonly zoomIn: string;
  readonly zoomOut: string;
}

export function PageView({
  state,
  alt,
  labels,
  toolbar,
  mark = null,
  onPoint,
  testId,
}: {
  readonly state: PhotoState;
  readonly alt: string;
  readonly labels: PageViewLabels;
  /** Before the zoom buttons, such as the page tabs. */
  readonly toolbar?: ReactNode;
  /**
   * A line to show, by where it sits down the page (0 top, 1 bottom); `key` names it, so the same
   * place picked again is brought into view again.
   */
  readonly mark?: { readonly key: string; readonly top: number } | null;
  /** A click on the page at this height (0 top, 1 bottom); true when it picked something there. */
  readonly onPoint?: (top: number) => boolean;
  readonly testId?: string | undefined;
}): React.JSX.Element {
  const frame = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(0);
  // Where the frame should scroll to once the page has its new size: the point clicked stays put.
  const anchor = useRef<{ x: number; y: number; px: number; py: number } | null>(null);
  useLayoutEffect(() => {
    const el = frame.current;
    const at = anchor.current;
    if (el === null || at === null) return;
    anchor.current = null;
    el.scrollLeft = at.x * el.scrollWidth - at.px;
    el.scrollTop = at.y * el.scrollHeight - at.py;
  }, [zoom]);
  // Another page starts fitted.
  const uri = state.kind === 'ready' ? state.uri : null;
  useLayoutEffect(() => {
    setZoom(0);
    frame.current?.scrollTo({ left: 0, top: 0 });
  }, [uri]);

  const zoomTo = (next: number, px?: number, py?: number): void => {
    const el = frame.current;
    if (el !== null) {
      const x = px ?? el.clientWidth / 2;
      const y = py ?? el.clientHeight / 2;
      anchor.current = {
        x: (el.scrollLeft + x) / el.scrollWidth,
        y: (el.scrollTop + y) / el.scrollHeight,
        px: x,
        py: y,
      };
    }
    setZoom(next);
  };
  const onClick = (event: MouseEvent<HTMLDivElement>): void => {
    const box = event.currentTarget.getBoundingClientRect();
    const el = frame.current;
    if (onPoint !== undefined && el !== null) {
      const top = (el.scrollTop + event.clientY - box.top) / el.scrollHeight;
      if (onPoint(top)) return;
    }
    zoomTo(zoom === 0 ? 2 : 0, event.clientX - box.left, event.clientY - box.top);
  };

  // A newly marked line: zoomed in enough to read, at the left where the text starts, and centred.
  const markKey = mark === null ? null : `${mark.key}@${uri ?? ''}`;
  const markTop = mark?.top ?? null;
  useLayoutEffect(() => {
    if (markKey === null || markTop === null || uri === null) return;
    setZoom((now) => Math.max(now, MARK_ZOOM));
    const el = frame.current;
    if (el === null) return;
    // Once the image has its zoomed size (the next frame), scroll the line to the middle.
    const id = requestAnimationFrame(() => {
      el.scrollTo({ left: 0, top: markTop * el.scrollHeight - el.clientHeight / 2 });
    });
    return () => cancelAnimationFrame(id);
  }, [markKey, markTop, uri]);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2" data-testid={testId}>
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">{toolbar}</div>
        <IconButton
          icon={ZoomOut}
          label={labels.zoomOut}
          size="sm"
          disabled={zoom === 0 || uri === null}
          onClick={() => zoomTo(zoom - 1)}
        />
        <IconButton
          icon={ZoomIn}
          label={labels.zoomIn}
          size="sm"
          disabled={zoom === ZOOMS.length - 1 || uri === null}
          onClick={() => zoomTo(zoom + 1)}
        />
      </div>
      <div
        ref={frame}
        onClick={uri === null ? undefined : onClick}
        className={clsx(
          'min-h-0 flex-1 overflow-auto rounded-sm border border-border bg-surface-alt',
          uri === null ? null : zoom === 0 ? 'cursor-zoom-in' : 'cursor-zoom-out',
        )}
        // A zoomed page is panned both ways on purpose.
        data-scroll-x="page"
        data-testid={testId === undefined ? undefined : `${testId}.frame`}
      >
        {uri === null ? (
          <div className="flex size-full min-h-40">
            <PhotoFace state={state} labels={labels} alt={alt} />
          </div>
        ) : (
          <div className="relative" style={{ width: `${ZOOMS[zoom]! * 100}%` }}>
            <img
              src={uri}
              alt={alt}
              draggable={false}
              className="block w-full max-w-none select-none bg-white"
            />
            {markTop === null ? null : (
              <div
                aria-hidden
                className="pointer-events-none absolute inset-x-0 rounded-sm border-2 border-primary"
                style={{ top: `${(markTop - BAND / 2) * 100}%`, height: `${BAND * 100}%` }}
                data-testid={testId === undefined ? undefined : `${testId}.mark`}
              />
            )}
          </div>
        )}
      </div>
    </div>
  );
}
