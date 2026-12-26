// A sent photo, video or document handed to this phone. The file is fetched as the person who asks
// and checked against what its message says before anything of it leaves the app.
import type {
  StaffChatHanded,
  StaffChatHandoff,
  StaffChatHandStep,
  StaffChatSentFile,
  ThumbnailLoader,
} from '@bolusi/modules/screen-kit';
import { CHAT_FILE_NAME_MAX, documentName, MEDIA_EXTENSION } from '@bolusi/schemas';

/** What the phone itself does with one file of the app's, handed over under a name. */
export type SentFilesPlatform = Readonly<
  Record<
    StaffChatHandStep,
    (file: {
      readonly uri: string;
      readonly name: string;
      readonly mime: StaffChatSentFile['mime'];
    }) => Promise<StaffChatHanded>
  >
>;

/** A document keeps its sender's name; a photo and a clip have none of their own. */
export function sentFileName(file: StaffChatSentFile): string {
  return file.kind === 'file'
    ? documentName(file.name, file.mime, CHAT_FILE_NAME_MAX)
    : `${file.kind === 'image' ? 'Foto' : 'Video'} ${file.mediaId.slice(-6)}.${MEDIA_EXTENSION[file.mime]}`;
}

let leaves = 0;

/** The person locked or left: a file still on its way to another app is no longer theirs to see. */
export function personLeft(): void {
  leaves += 1;
}

/** Tells, from now on, whether the person here has stayed. */
export function whoIsHere(): () => boolean {
  const before = leaves;
  return () => leaves === before;
}

const STEPS: readonly StaffChatHandStep[] = ['open', 'save', 'share'];

export function phoneHandoff(load: ThumbnailLoader, platform: SentFilesPlatform): StaffChatHandoff {
  return {
    steps: () => STEPS,
    run: async (step, file) => {
      const { mediaId, sha256, mime } = file;
      const stayed = whoIsHere();
      const here = await load({ kind: 'signed', mediaId, sha256, mime });
      if (!stayed()) return 'cancelled';
      if (here.kind === 'unavailable') return 'unavailable';
      if (here.kind !== 'ready') return 'failed';
      return platform[step]({ uri: here.uri, name: sentFileName(file), mime });
    },
  };
}
