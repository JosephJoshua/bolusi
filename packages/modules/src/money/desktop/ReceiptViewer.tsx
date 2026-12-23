import { t } from '@bolusi/i18n';
import type { MediaRef } from '@bolusi/schemas';
import { PhotoViewer } from '@bolusi/ui-web';

import { capturedThumbnailRef, useThumbnailState } from '../../screen-kit/index.js';

import { tm } from '../i18n.js';
import { useMoneyRuntime } from '../runtime.js';

/** A photo of a receipt or a card machine's slip, full size, hash-checked before it shows. */
export function ReceiptViewer({
  title,
  receipt,
  onClose,
}: {
  readonly title: string;
  readonly receipt: MediaRef | null;
  readonly onClose: () => void;
}): React.JSX.Element {
  const runtime = useMoneyRuntime();
  const state = useThumbnailState(
    runtime.loadThumbnail,
    receipt === null ? null : capturedThumbnailRef(receipt),
  );
  return (
    <PhotoViewer
      photos={
        receipt === null
          ? []
          : [
              {
                key: receipt.mediaId,
                caption: title,
                group: title,
                state,
              },
            ]
      }
      index={receipt === null ? null : 0}
      onIndexChange={() => undefined}
      onClose={onClose}
      labels={{
        unavailable: tm('money.move.photoUnavailable'),
        mismatch: tm('money.move.photoMismatch'),
        close: t('core.action.close'),
        previous: tm('money.history.photoPrevious'),
        next: tm('money.history.photoNext'),
        download: tm('money.history.photoDownload'),
        position: (index, total) => tm('money.history.photoPosition', { index, total }),
      }}
    />
  );
}
