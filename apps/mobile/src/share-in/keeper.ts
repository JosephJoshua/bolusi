// Keeping what was shared in as the signed-in person's own, through the same media client as a
// photo they took and a file they chose.
import type { PickedImage } from '@bolusi/device/media/import';
import type { MediaClient } from '@bolusi/device/media/client';

import type { ShareInPort, ShareKeeper } from './share-in.js';

/** What the phone gives the shares: the port, and a photo made small by the camera's own rule. */
export interface PhoneShareIn extends ShareInPort {
  readonly photo: (uri: string) => Promise<PickedImage>;
}

export function createShareKeeper({
  media,
  identity,
  photo,
}: {
  readonly media: Pick<MediaClient, 'importImage' | 'keepPickedDocument' | 'keepSavedVideo'>;
  readonly identity: Parameters<MediaClient['importImage']>[0];
  readonly photo: PhoneShareIn['photo'];
}): ShareKeeper {
  return {
    photo: async (uri) => {
      const outcome = await media.importImage(identity, await photo(uri));
      if (outcome.kind === 'refused_low_storage') throw new Error('storage is nearly full');
      const { mediaId, sha256, mime, sizeBytes } = outcome.ref;
      return { kind: 'image', mediaId, sha256, mime, sizeBytes };
    },
    video: ({ uri, durationMs }) =>
      media.keepSavedVideo(identity, { uri, mime: 'video/mp4', durationMs }),
    file: ({ uri, mime }) => media.keepPickedDocument(identity, { uri, mime }),
  };
}
