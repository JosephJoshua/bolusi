// What the phone's camera, recorder and signature pad ask of the device's media, answered by the
// core: it keeps, seals and queues what was taken as the person signed in.
import type { CoreClient } from '@desktop/renderer/core-client.js';
import type { CoreCaptureOutcome, CoreVideoLoad, CoreVideoOutcome } from '@desktop/core/api.js';
import { compressPhoto, playableVideo } from '@desktop/renderer/capture.js';
import type { ThumbnailState } from '@bolusi/modules/screen-kit';
import { isVideoMime } from '@bolusi/schemas';
import type { CaptureMedia } from '@mobile/src/media/CaptureHost.js';
import type { SignatureMedia } from '@mobile/src/media/SignatureHost.js';
import type { VideoMedia } from '@mobile/src/media/VideoHost.js';

import { takeBytes } from './blobs.js';

/** The clip last shown. Its url stands until the next one, so it still plays after a lock. */
let clipShown: string | null = null;

function showClip(url: string): string {
  if (clipShown !== null) URL.revokeObjectURL(clipShown);
  clipShown = url;
  return url;
}

export function coreMedia(
  client: CoreClient,
  userId: string,
): CaptureMedia & VideoMedia & SignatureMedia {
  return {
    // The core refuses a photo there is no room for; nothing warns ahead of it in a browser.
    storageBand: () => 'normal',
    async capturePhoto(_identity, camera) {
      const shot = await camera.takePicture();
      const outcome = await client.call<CoreCaptureOutcome>(
        'media.importImage',
        userId,
        await compressPhoto(await takeBytes(shot.uri)),
      );
      if (outcome.kind === 'captured') return { kind: 'captured', ref: outcome.mediaRef };
      if (outcome.kind === 'refused_low_storage') return { kind: 'refused_low_storage' };
      throw new Error('the core kept no photo');
    },
    async captureSignature(_identity, strokes, pad) {
      const outcome = await client.call<CoreCaptureOutcome>(
        'media.captureSignature',
        userId,
        strokes,
        pad,
      );
      if (outcome.kind === 'captured') return { kind: 'captured', ref: outcome.mediaRef };
      return { kind: outcome.kind };
    },
    async keepPaperSignature(_identity, signature) {
      const outcome = await client.call<CoreCaptureOutcome>(
        'media.keepPaperSignature',
        userId,
        signature,
      );
      if (outcome.kind === 'captured') return { kind: 'captured', ref: outcome.mediaRef };
      return { kind: outcome.kind };
    },
    async importVideo(_identity, recorded) {
      const { bytes } = await takeBytes(recorded.uri);
      const outcome = await client.call<CoreVideoOutcome>('media.importVideo', userId, {
        bytes,
        mime: recorded.mime,
        durationMs: null,
      });
      if (outcome.kind === 'captured') return { kind: 'imported', ref: outcome.videoRef };
      return { kind: outcome.kind };
    },
    async loadForRender(ref) {
      const { mediaId, sha256, mime } = ref;
      if (isVideoMime(mime)) {
        const clip = playableVideo(
          await client.call<CoreVideoLoad>('media.loadVideo', userId, { mediaId, sha256, mime }),
        );
        if (clip.kind === 'ready') return { kind: 'cached', uri: showClip(clip.url) };
        return { kind: clip.kind === 'unavailable' ? 'unavailable' : 'mismatch' };
      }
      const photo = await client.call<ThumbnailState>('repair.loadThumbnail', userId, {
        kind: 'signed',
        mediaId,
        sha256,
        mime,
      });
      if (photo.kind === 'ready') return { kind: 'cached', uri: photo.uri };
      return { kind: photo.kind === 'mismatch' ? 'mismatch' : 'unavailable' };
    },
  };
}
