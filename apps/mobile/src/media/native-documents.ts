// The document picker bindings: for a PDF sent in the staff chat (at the end of this file), and for
// `InventoryRuntime.pickSpreadsheet` (the Olsera import, the sheet of
// debts from before Bolusi): the system file picker, limited to Excel workbooks and CSV files, then
// the chosen file's bytes. Native only, and not
// device-verified here, like the rest of this folder's native files.
import * as DocumentPicker from 'expo-document-picker';
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';

import type { InventoryRuntime } from '@bolusi/modules/inventory/screens';

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export const pickSpreadsheet: NonNullable<InventoryRuntime['pickSpreadsheet']> = async () => {
  const result = await DocumentPicker.getDocumentAsync({
    type: [
      XLSX_MIME,
      'application/vnd.ms-excel',
      'text/csv',
      'text/comma-separated-values',
      'application/octet-stream',
    ],
    copyToCacheDirectory: true,
    multiple: false,
  });
  const asset = result.canceled ? undefined : result.assets[0];
  if (asset === undefined) return null;
  const file = new File(asset.uri);
  try {
    return { name: asset.name, bytes: new Uint8Array(await file.arrayBuffer()) };
  } finally {
    // The cached copy is only needed while it is read; the import keeps nothing on disk.
    if (file.exists) file.delete();
  }
};

/** What the phone gives the chat for a PDF: the system file picker and the "open with" sheet. */
export interface ChatDocumentPlatform {
  /** The chosen PDF, copied to the cache where the media client takes it from; null on cancel. */
  pick(): Promise<{ readonly uri: string; readonly name: string } | null>;
  /** Hands a file kept on this phone to the app the person picks to open it. */
  hand(uri: string, name: string): Promise<boolean>;
}

export const expoChatDocuments: ChatDocumentPlatform = {
  pick: async () => {
    const result = await DocumentPicker.getDocumentAsync({
      type: 'application/pdf',
      copyToCacheDirectory: true,
      multiple: false,
    });
    const asset = result.canceled ? undefined : result.assets[0];
    return asset === undefined ? null : { uri: asset.uri, name: asset.name };
  },
  hand: async (uri, name) => {
    if (!(await Sharing.isAvailableAsync())) return false;
    // Under its own name, so the app it goes to shows what the sender called it. The last one is
    // cleared before the next is written: the app it went to may still be reading it.
    const folder = new Directory(Paths.cache, 'chat-documents');
    if (folder.exists) folder.delete();
    folder.create({ intermediates: true });
    const named = new File(folder, name.replace(/[\\/:*?"<>|]/g, '_'));
    await new File(uri).copy(named);
    await Sharing.shareAsync(named.uri, {
      mimeType: 'application/pdf',
      UTI: 'com.adobe.pdf',
      dialogTitle: name,
    });
    return true;
  },
};
