// The document picker bindings: for a document sent in the staff chat (at the end of this file), for a
// file sent with a question to Tanya AI, and for
// `InventoryRuntime.pickSpreadsheet` (the Olsera import, the sheet of
// debts from before Bolusi): the system file picker, limited to Excel workbooks and CSV files, then
// the chosen file's bytes. Native only, and not
// device-verified here, like the rest of this folder's native files.
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';

import type { InventoryRuntime } from '@bolusi/modules/inventory/screens';
import type { PickedFile } from '@bolusi/modules/screen-kit';
import { ASK_FILE_MAX_BYTES, DOCUMENT_MIMES } from '@bolusi/schemas';

import type { PickedCopy } from './chat-files.js';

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

/** A document for the staff chat, copied to the cache the media client takes it from. */
export async function pickChatDocument(): Promise<PickedCopy | null> {
  const result = await DocumentPicker.getDocumentAsync({
    // Phones name a CSV file in more ways than one; what is chosen is checked again.
    type: [...DOCUMENT_MIMES, 'text/comma-separated-values'],
    copyToCacheDirectory: true,
    multiple: false,
  });
  const asset = result.canceled ? undefined : result.assets[0];
  return asset === undefined ? null : { uri: asset.uri, name: asset.name, mime: asset.mimeType };
}
