// Documents (PDF) in the chat on the PC: one is chosen from this PC's files and kept by the core
// like any capture; a sent one is fetched, checked against what its message says and saved in the
// person's downloads.
import { base64ToBytes, bytesToBase64 } from '@bolusi/core';
import type { DocumentKeeping } from '@bolusi/device/media/client';
import type {
  StaffChatFiles,
  StaffChatPickedFile,
  ThumbnailState,
} from '@bolusi/modules/screen-kit';
import { saveAsDownload } from '@bolusi/modules/repair/desktop';
import { CHAT_FILE_NAME_MAX, DOCUMENT_MAX_SIZE_BYTES } from '@bolusi/schemas';

import { pickPdfFile } from '../capture.js';
import type { CoreClient } from '../core-client.js';

export function createWindowChatFiles(client: CoreClient, userId: string): StaffChatFiles {
  const keep = async (picked: {
    readonly bytes: Uint8Array;
    readonly name: string;
  }): Promise<StaffChatPickedFile> => {
    // Refused here too, so a file too big to send never crosses to the core.
    if (picked.bytes.length > DOCUMENT_MAX_SIZE_BYTES) return 'tooLarge';
    const kept = await client
      .call<DocumentKeeping>('chat.keepDocument', userId, {
        mimeType: 'application/pdf',
        base64: bytesToBase64(picked.bytes),
      })
      .catch((): DocumentKeeping => 'notKept');
    if (typeof kept === 'string') return kept;
    return {
      kind: 'file',
      ...kept,
      name: picked.name.trim().slice(0, CHAT_FILE_NAME_MAX) || 'PDF',
    };
  };
  return {
    pick: async () => {
      const picked = await pickPdfFile();
      return picked === null ? null : keep(picked);
    },
    keep: async (file) =>
      // Its size is known before it is read.
      file.size > DOCUMENT_MAX_SIZE_BYTES
        ? 'tooLarge'
        : keep({ bytes: new Uint8Array(await file.arrayBuffer()), name: file.name }),
    open: async (file) => {
      const here = await client.call<ThumbnailState>('repair.loadThumbnail', userId, {
        kind: 'signed',
        mediaId: file.mediaId,
        sha256: file.sha256,
        mime: file.mime,
      });
      if (here.kind === 'unavailable') return 'unavailable';
      if (here.kind !== 'ready') return 'failed';
      // The core hands the window a data uri.
      const bytes = base64ToBytes(here.uri.slice(here.uri.indexOf(',') + 1));
      await saveAsDownload({ name: file.name, mime: file.mime, bytes });
      return 'saved';
    },
  };
}
