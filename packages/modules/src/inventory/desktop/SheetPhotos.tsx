// "Foto lembar hitung" on the counter PC: the filled paper sheets an opname's counts were read
// from, opened over the window.
import { t } from '@bolusi/i18n';
import { PhotoViewer } from '@bolusi/ui-web';
import { useState } from 'react';

import { useThumbnailState, type ThumbnailLoader } from '../../screen-kit/index.js';
import { ti } from '../i18n.js';
import type { OpnameSheetPhoto } from '../opname/queries.js';
import { sheetPhotoText } from '../opname/view.js';
import { useInventoryRuntime } from '../runtime.js';

const NO_PHOTO: ThumbnailLoader = () => Promise.resolve({ kind: 'unavailable' });

export function SheetPhotos({
  photos,
  onClose,
}: {
  readonly photos: readonly OpnameSheetPhoto[];
  readonly onClose: () => void;
}): React.JSX.Element {
  const runtime = useInventoryRuntime();
  const [open, setOpen] = useState(0);
  const state = useThumbnailState(runtime.loadPhoto ?? NO_PHOTO, photos[open]?.ref ?? null);
  return (
    <PhotoViewer
      photos={photos.map((photo, at) => ({
        key: photo.mediaId,
        caption: ti('inventory.opname.detail.sheetPhotos'),
        group: sheetPhotoText(photo),
        state: at === open ? state : { kind: 'loading' },
      }))}
      index={open}
      onIndexChange={setOpen}
      onClose={onClose}
      labels={{
        unavailable: ti('inventory.opname.scan.photoUnavailable'),
        mismatch: ti('inventory.opname.scan.photoMismatch'),
        close: t('core.action.close'),
        previous: ti('inventory.opname.detail.sheetPhotoPrevious'),
        next: ti('inventory.opname.detail.sheetPhotoNext'),
        download: '',
        position: (number, pages) => ti('inventory.opname.scan.pageOf', { number, pages }),
      }}
    />
  );
}
