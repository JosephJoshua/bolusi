/** A photo of broken pieces of a Kiriman, small in its place or full screen. */
import { t } from '@bolusi/i18n';
import type { MediaRef } from '@bolusi/schemas';
import { PhotoViewer } from '@bolusi/ui';

import { ThumbnailView } from '../../../screen-kit/screens/photo-thumb.js';
import { ti } from '../../i18n.js';
import { useDamagePhoto } from '../../transfers/damage-view.js';

export function DamageThumb({
  photo,
  full,
  testID,
}: {
  readonly photo: MediaRef;
  readonly full?: boolean | undefined;
  readonly testID: string;
}): React.JSX.Element {
  return <ThumbnailView state={useDamagePhoto(photo)} full={full} testID={testID} />;
}

/** Mounted in the screen's `overlay`. */
export function DamagePhotoViewer({
  photo,
  about,
  onClose,
  testID,
}: {
  readonly photo: MediaRef;
  /** The line under the title: which Kiriman it belongs to. */
  readonly about: string;
  readonly onClose: () => void;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <PhotoViewer
      photos={[{ key: photo.mediaId, label: ti('inventory.transfer.broken.photo') }]}
      initialIndex={0}
      renderImage={() => <DamageThumb photo={photo} full testID={`${testID}.image`} />}
      onClose={onClose}
      labels={{
        close: t('core.action.close'),
        share: t('core.action.close'),
        position: () => about,
        shareFailed: '',
      }}
      testID={testID}
    />
  );
}
