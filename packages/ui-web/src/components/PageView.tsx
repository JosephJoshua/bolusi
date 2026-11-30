// A photo of a paper page read up close beside a form, such as a supplier's nota beside its lines:
// fitted to the width at first, a click zooms in where it lands and a second click fits it again,
// the buttons step the zoom, and a zoomed page scrolls both ways inside its frame.
import { clsx } from 'clsx';
import { ZoomIn, ZoomOut } from 'lucide-react';
import { useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';

import { IconButton } from './IconButton.js';
import { PhotoFace, type PhotoLabels, type PhotoState } from './Photo.js';

const ZOOMS = [1, 1.5, 2, 3] as const;

export interface PageViewLabels extends PhotoLabels {
  readonly zoomIn: string;
  readonly zoomOut: string;
}

export function PageView({
  state,
  alt,
  labels,
  toolbar,
  testId,
}: {
  readonly state: PhotoState;
  readonly alt: string;
  readonly labels: PageViewLabels;
  /** Before the zoom buttons, such as the page tabs. */
  readonly toolbar?: ReactNode;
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
    zoomTo(zoom === 0 ? 2 : 0, event.clientX - box.left, event.clientY - box.top);
  };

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
        data-testid={testId === undefined ? undefined : `${testId}.frame`}
      >
        {uri === null ? (
          <div className="flex size-full min-h-40">
            <PhotoFace state={state} labels={labels} alt={alt} />
          </div>
        ) : (
          <img
            src={uri}
            alt={alt}
            draggable={false}
            className="block max-w-none select-none bg-white"
            style={{ width: `${ZOOMS[zoom]! * 100}%` }}
          />
        )}
      </div>
    </div>
  );
}
