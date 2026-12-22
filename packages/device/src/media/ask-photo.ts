// A photo as a question to Tanya AI carries it: the JPEG this device already made small (06 §2.2),
// in base64. NODE-SAFE: reading the file is the platform's (`base64Of`).
import type { ThumbnailLoader } from '@bolusi/modules/screen-kit';
import { ASK_PHOTO_MAX_BYTES, type AskPhoto, type MediaRef } from '@bolusi/schemas';

const JPEG_DATA = 'data:image/jpeg;base64,';

/** Reads a photo just taken or picked to send; null when it is not here or too large to send. */
export function createAskPhotoReader(
  load: ThumbnailLoader,
  base64Of: (uri: string) => Promise<string>,
): (photo: MediaRef) => Promise<AskPhoto | null> {
  return async ({ mediaId, sha256, mime }) => {
    if (mime !== 'image/jpeg') return null;
    const file = await load({ kind: 'signed', mediaId, sha256, mime });
    if (file.kind !== 'ready') return null;
    const image = file.uri.startsWith(JPEG_DATA)
      ? file.uri.slice(JPEG_DATA.length)
      : await base64Of(file.uri);
    return (image.length / 4) * 3 > ASK_PHOTO_MAX_BYTES + 2 ? null : { mimeType: mime, image };
  };
}
