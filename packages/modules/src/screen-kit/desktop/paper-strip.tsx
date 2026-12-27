// A strip of a photographed paper page around one line, enlarged from its left edge where the
// writing starts, so what a reading was unsure of is compared with the paper beside it; the phone's
// is `screens/paper-strip.tsx`. A click opens the whole page.
import type { ThumbnailRef } from '@bolusi/schemas';
import { ZoomIn } from 'lucide-react';

import { useThumbnailState, type ThumbnailLoader } from '../index.js';

/** How many times the strip's width the page is drawn at. */
const ZOOM = 1.6;

export function PaperStrip({
  load,
  page,
  top,
  label,
  onOpen,
  testId,
}: {
  readonly load: ThumbnailLoader;
  readonly page: ThumbnailRef;
  /** Where the line sits down the page, 0 top, 1 bottom. */
  readonly top: number;
  /** What a click does: "Lihat di hal. 2". */
  readonly label: string;
  readonly onOpen: () => void;
  readonly testId: string;
}): React.JSX.Element | null {
  const state = useThumbnailState(load, page);
  if (state.kind !== 'ready') return null;
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onOpen}
      className="relative block h-14 w-full max-w-xl cursor-zoom-in overflow-hidden rounded-sm border border-border bg-surface-alt focus-visible:outline-2 focus-visible:outline-primary"
      data-testid={testId}
    >
      <img
        src={state.uri}
        alt=""
        draggable={false}
        className="absolute left-0 top-1/2 max-w-none"
        style={{ width: `${String(ZOOM * 100)}%`, transform: `translateY(-${String(top * 100)}%)` }}
      />
      <span className="absolute bottom-1 right-1 rounded-sm bg-surface p-1 text-text">
        <ZoomIn size={16} aria-hidden />
      </span>
    </button>
  );
}
