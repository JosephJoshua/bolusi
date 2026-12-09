/** The system share sheet (expo-sharing), bound for `createPhotoSharer` and "Unduh Excel". Native only. */
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';

import type { SharePlatform } from '@bolusi/device/media/share';
import type { SaveFile } from '@bolusi/modules/screen-kit';

export const expoSharePlatform: SharePlatform = {
  isAvailable: () => Sharing.isAvailableAsync(),
  share: (uri, mimeType) => Sharing.shareAsync(uri, { mimeType }),
};

/**
 * "Unduh Excel" on a phone: the file is written to the app's cache and handed to the share sheet
 * (Files, Drive, WhatsApp). The last one is cleared before the next is written, not right after
 * sharing: the app it went to may still be reading it.
 */
export const expoSaveFile: SaveFile = async (file) => {
  if (!(await Sharing.isAvailableAsync())) return 'failed';
  const folder = new Directory(Paths.cache, 'downloads');
  if (folder.exists) folder.delete();
  folder.create({ intermediates: true });
  const saved = new File(folder, file.name);
  saved.write(file.bytes);
  await Sharing.shareAsync(saved.uri, {
    mimeType: file.mime,
    UTI: 'org.openxmlformats.spreadsheetml.sheet',
    dialogTitle: file.name,
  });
  return 'shared';
};
