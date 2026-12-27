// Choosing a document or a saved video for the staff chat on a phone: chosen with the phone's own
// pickers, checked against what the chat sends, and kept by the media client as the signed-in
// person's own.
import type { MediaClient } from '@bolusi/device/media/client';
import type { StaffChatPickedFile, StaffChatPickedVideo } from '@bolusi/modules/screen-kit';
import { CHAT_FILE_NAME_MAX, documentMimeOf, documentName, isVideoMime } from '@bolusi/schemas';

import type { SentFilesPlatform } from './sent-files.js';

/** What a picker hands over: a copy in the cache, and what the phone says about it. */
export interface PickedCopy {
  readonly uri: string;
  readonly name: string | null;
  readonly mime: string | undefined;
}

/** What the phone gives the chat for files. */
export interface ChatFilePlatform {
  /** Null when the person chose none. */
  readonly pickDocument: () => Promise<PickedCopy | null>;
  readonly pickVideo: () => Promise<(PickedCopy & { readonly durationMs: number | null }) | null>;
  /** Deletes a copy that is not kept. */
  readonly drop: (uri: string) => void;
  readonly hand: SentFilesPlatform;
  /** Deletes the copies handed to other apps, as the person locks or leaves. */
  readonly forget: () => void;
}

export interface PhoneChatFiles {
  readonly pick: () => Promise<StaffChatPickedFile>;
  readonly pickVideo: () => Promise<StaffChatPickedVideo>;
  readonly hand: SentFilesPlatform;
}

export function createPhoneChatFiles({
  platform,
  media,
  identity,
}: {
  readonly platform: ChatFilePlatform;
  readonly media: Pick<MediaClient, 'keepPickedDocument' | 'keepSavedVideo'>;
  readonly identity: Parameters<MediaClient['keepPickedDocument']>[0];
}): PhoneChatFiles {
  return {
    pick: async () => {
      const picked = await platform.pickDocument();
      if (picked === null) return null;
      const mime = documentMimeOf(picked.name ?? '', picked.mime);
      if (mime === null) {
        platform.drop(picked.uri);
        return 'notAllowed';
      }
      const kept = await media.keepPickedDocument(identity, { uri: picked.uri, mime });
      return typeof kept === 'string'
        ? kept
        : {
            kind: 'file',
            ...kept,
            name: documentName(picked.name ?? '', mime, CHAT_FILE_NAME_MAX),
          };
    },
    pickVideo: async () => {
      const picked = await platform.pickVideo();
      if (picked === null) return null;
      // An iPhone's MOV holds what an MP4 does; anything the phone cannot name is read as one too,
      // and refused when it is not.
      const mime =
        picked.mime !== undefined && isVideoMime(picked.mime)
          ? picked.mime
          : picked.mime === undefined || picked.mime === 'video/quicktime'
            ? 'video/mp4'
            : null;
      if (mime === null) {
        platform.drop(picked.uri);
        return 'notVideo';
      }
      const { uri, durationMs } = picked;
      const kept = await media.keepSavedVideo(identity, { uri, mime, durationMs });
      return typeof kept === 'string' ? kept : { kind: 'video', ...kept };
    },
    hand: platform.hand,
  };
}
