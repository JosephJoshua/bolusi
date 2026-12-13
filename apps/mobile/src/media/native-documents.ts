// The document picker binding for `InventoryRuntime.pickSpreadsheet` (the Olsera import, the sheet of
// debts from before Bolusi): the system file picker, limited to Excel workbooks and CSV files, then
// the chosen file's bytes. Native only, and not
// device-verified here, like the rest of this folder's native files.
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';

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
