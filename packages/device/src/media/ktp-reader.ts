// Reading a KTP on the phone itself: the photo just taken, through the on-device text reader, to the
// NIK and name (modules sales/ktp.ts). Nothing leaves the phone. Platform-free: the app hands in the
// native reader, and a build without one offers no reading.
import { capturedThumbnailRef, type ThumbnailLoader } from '@bolusi/modules/screen-kit';
import { readKtpLines, type KtpReader } from '@bolusi/modules/sales';

/** The printed lines of the picture at `uri`, top to bottom. */
export type PrintedLinesReader = (uri: string) => Promise<readonly string[]>;

export function createKtpTextReader(
  load: ThumbnailLoader,
  readLines: PrintedLinesReader,
): KtpReader {
  return async (photo) => {
    try {
      const file = await load(capturedThumbnailRef(photo));
      if (file.kind !== 'ready') return { kind: 'unavailable' };
      const result = readKtpLines(await readLines(file.uri));
      return result.nik === null && result.name === null
        ? { kind: 'unread' }
        : { kind: 'read', result };
    } catch {
      return { kind: 'unavailable' };
    }
  };
}
