// The pages of a supplier's nota over the whole window, on the counter PC; the phone's is
// `screens/nota-viewer.tsx`.
import { t } from '@bolusi/i18n';
import type { ThumbnailRef } from '@bolusi/schemas';
import { PhotoViewer } from '@bolusi/ui-web';
import { useState } from 'react';

import { useThumbnailState, type ThumbnailLoader } from '../../screen-kit/index.js';
import { tp } from '../i18n.js';
import { usePurchasingRuntime } from '../runtime.js';

const NO_PHOTO: ThumbnailLoader = () => Promise.resolve({ kind: 'unavailable' });

export function NotaPhotos({
  pages,
  start,
  onClose,
}: {
  readonly pages: readonly { readonly mediaId: string; readonly ref: ThumbnailRef }[];
  /** The page it opens on, from 0. */
  readonly start: number;
  readonly onClose: () => void;
}): React.JSX.Element {
  const [open, setOpen] = useState(start);
  const load = usePurchasingRuntime().loadPhoto ?? NO_PHOTO;
  const state = useThumbnailState(load, pages[open]?.ref ?? null);
  return (
    <PhotoViewer
      photos={pages.map((page, at) => ({
        key: page.mediaId,
        caption: tp('purchasing.receive.nota.camera'),
        group: '',
        state: at === open ? state : { kind: 'loading' },
      }))}
      index={open}
      onIndexChange={setOpen}
      onClose={onClose}
      labels={{
        unavailable: tp('purchasing.receive.nota.photoUnavailable'),
        mismatch: tp('purchasing.receive.nota.photoMismatch'),
        close: t('core.action.close'),
        previous: tp('purchasing.receive.nota.pagePrevious'),
        next: tp('purchasing.receive.nota.pageNext'),
        download: '',
        position: (number, total) => tp('purchasing.receive.nota.pageOf', { number, pages: total }),
      }}
    />
  );
}
