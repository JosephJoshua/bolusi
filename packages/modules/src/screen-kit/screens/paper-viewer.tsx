/** The pages of a photographed paper on the whole screen, one at a time. */
import { t } from '@bolusi/i18n';
import type { ThumbnailRef } from '@bolusi/schemas';
import { PhotoViewer } from '@bolusi/ui';

import { useThumbnailState, type ThumbnailLoader } from '../index.js';
import { ThumbnailView } from './photo-thumb.js';

export interface PaperViewerPage {
  readonly mediaId: string;
  readonly ref: ThumbnailRef;
  /** What names the page over it; its position without one. */
  readonly label?: string | undefined;
}

export function PaperViewer({
  load,
  pages,
  index,
  position,
  words,
  onClose,
  testID,
}: {
  readonly load: ThumbnailLoader;
  readonly pages: readonly PaperViewerPage[];
  /** The page it opens on, from 0. */
  readonly index: number;
  /** "Halaman 1 dari 3", counted from 1. */
  readonly position: (at: number, total: number) => string;
  /** What is said of a page whose photo is not there. */
  readonly words: { readonly unavailable: string; readonly mismatch: string };
  readonly onClose: () => void;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <PhotoViewer
      photos={pages.map((page, at) => ({
        key: page.mediaId,
        label: page.label ?? position(at + 1, pages.length),
      }))}
      initialIndex={index}
      renderImage={(at) => {
        const page = pages[at];
        return page === undefined ? null : (
          <PageImage load={load} page={page.ref} words={words} testID={`${testID}.${String(at)}`} />
        );
      }}
      onClose={onClose}
      labels={{ close: t('core.action.close'), share: '', position, shareFailed: '' }}
      testID={testID}
    />
  );
}

function PageImage({
  load,
  page,
  words,
  testID,
}: {
  readonly load: ThumbnailLoader;
  readonly page: ThumbnailRef;
  readonly words: { readonly unavailable: string; readonly mismatch: string };
  readonly testID: string;
}): React.JSX.Element {
  return <ThumbnailView state={useThumbnailState(load, page)} full words={words} testID={testID} />;
}
