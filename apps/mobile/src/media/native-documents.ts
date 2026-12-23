// The document picker bindings: for a PDF sent in the staff chat (at the end of this file), for a
// file sent with a question to Tanya AI, and for
// `InventoryRuntime.pickSpreadsheet` (the Olsera import, the sheet of
// debts from before Bolusi): the system file picker, limited to Excel workbooks and CSV files, then
// the chosen file's bytes. Native only, and not
// device-verified here, like the rest of this folder's native files.
import * as DocumentPicker from 'expo-document-picker';
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';

import type { InventoryRuntime } from '@bolusi/modules/inventory/screens';
import type { PickedFile } from '@bolusi/modules/screen-kit';
import { ASK_FILE_MAX_BYTES } from '@bolusi/schemas';

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const SHEET_MIMES = [
  XLSX_MIME,
  'application/vnd.ms-excel',
  'text/csv',
  'text/comma-separated-values',
  'application/octet-stream',
];

/** The bytes of a file chosen with the system picker, null when it is over `maxBytes`. */
async function pickBytes(type: string[], maxBytes: number): Promise<PickedFile | null> {
  const result = await DocumentPicker.getDocumentAsync({
    type,
    copyToCacheDirectory: true,
    multiple: false,
  });
  const asset = result.canceled ? undefined : result.assets[0];
  if (asset === undefined) return null;
  const file = new File(asset.uri);
  try {
    const { name } = asset;
    if (file.size > maxBytes) return { name, bytes: null };
    return { name, bytes: new Uint8Array(await file.arrayBuffer()) };
  } finally {
    // The cached copy is only needed while it is read: nothing of it stays on disk.
    if (file.exists) file.delete();
  }
}

export const pickSpreadsheet: NonNullable<InventoryRuntime['pickSpreadsheet']> = async () => {
  const picked = await pickBytes(SHEET_MIMES, Infinity);
  return picked === null || picked.bytes === null
    ? null
    : { name: picked.name, bytes: picked.bytes };
};

/** A PDF, Excel or CSV file for a question to Tanya AI. */
export const pickQuestionFile = (): Promise<PickedFile | null> =>
  pickBytes(['application/pdf', ...SHEET_MIMES, 'text/plain'], ASK_FILE_MAX_BYTES);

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
