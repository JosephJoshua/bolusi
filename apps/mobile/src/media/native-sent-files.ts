// What the phone does with a file sent in the chat: `modules/sent-files` opens it in the phone's own
// viewer or keeps it in the gallery or in Unduhan, and expo-sharing hands it to another app. Native
// only, and not device-verified here, like the rest of this folder's native files.
import { requireOptionalNativeModule } from 'expo';
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';

import type { StaffChatHanded } from '@bolusi/modules/screen-kit';
import type { DocumentMime, MediaMime } from '@bolusi/schemas';

import type { ChatFilePlatform } from './chat-files.js';
import { pickChatDocument } from './native-documents.js';
import { pickSavedVideo } from './native-gallery.js';
import { phoneFull } from './phone-room.js';
import { personLeft, whoIsHere, type SentFilesPlatform } from './sent-files.js';

/** The native module's name on both platforms (`modules/sent-files`). */
interface SentFilesModule {
  open(uri: string, mime: string): Promise<'opened' | 'noApp'>;
  /** Takes away the viewer or the sheet still up (iPhone, where they lie over the lock). */
  close?(): Promise<void>;
  save(
    uri: string,
    name: string,
    mime: string,
  ): Promise<'gallery' | 'downloads' | 'place' | 'denied' | 'cancelled' | 'unsupported'>;
}
const sentFiles = requireOptionalNativeModule<SentFilesModule>('SentFiles');

/** What iOS calls each kind; the photos and clips it knows by their own. */
const UTI: Record<Exclude<MediaMime, `audio/${string}`>, string> = {
  'image/jpeg': 'public.jpeg',
  'image/png': 'public.png',
  'video/mp4': 'public.mpeg-4',
  'video/webm': 'org.webmproject.webm',
  ...({
    'application/pdf': 'com.adobe.pdf',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':
      'org.openxmlformats.spreadsheetml.sheet',
    'application/vnd.ms-excel': 'com.microsoft.excel.xls',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
      'org.openxmlformats.wordprocessingml.document',
    'application/msword': 'com.microsoft.word.doc',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation':
      'org.openxmlformats.presentationml.presentation',
    'text/csv': 'public.comma-separated-values-text',
    'text/plain': 'public.plain-text',
  } satisfies Record<DocumentMime, string>),
};

const SAVED = {
  gallery: 'savedGallery',
  downloads: 'savedDownloads',
  place: 'savedPlace',
  denied: 'denied',
  cancelled: 'cancelled',
} as const satisfies Record<string, StaffChatHanded>;

const folder = (): Directory => new Directory(Paths.cache, 'chat-documents');

/** Deletes the copies handed over before: the app one went to is done with it by then. */
export function clearSentFiles(): void {
  const dir = folder();
  if (dir.exists) dir.delete();
}

type Given = Parameters<SentFilesPlatform['share']>[0];

/**
 * A copy under its own name, so the app it goes to shows what the sender called it; null, and no
 * copy, where the person has left meanwhile.
 */
async function copyOf({ uri, name }: Given, stayed: () => boolean): Promise<string | null> {
  if (!stayed()) return null;
  clearSentFiles();
  const dir = folder();
  dir.create({ intermediates: true });
  const named = new File(dir, name.replace(/[\\/:*?"<>|]/g, '_'));
  try {
    await new File(uri).copy(named);
  } catch (error) {
    // Its folder goes as the person leaves.
    if (stayed()) throw error;
  }
  if (stayed()) return named.uri;
  if (named.exists) named.delete();
  return null;
}

/** Ends the wait for the share sheet that is up. */
let letGo = (): void => undefined;

async function share(file: Given, stayed = whoIsHere()): Promise<StaffChatHanded> {
  if (!(await Sharing.isAvailableAsync())) return 'failed';
  const copy = await copyOf(file, stayed);
  if (copy === null) return 'cancelled';
  const shared = Sharing.shareAsync(copy, {
    mimeType: file.mime,
    UTI: UTI[file.mime],
    dialogTitle: file.name,
  }).then(() => 'shared' as const);
  // A sheet taken away by the lock may never answer, and the buttons wait for one.
  const left = new Promise<'cancelled'>((done) => {
    letGo = () => done('cancelled');
  });
  return Promise.race([shared, left]);
}

const hand: SentFilesPlatform = {
  open: async (file) => {
    if (sentFiles === null) return share(file);
    const copy = await copyOf(file, whoIsHere());
    return copy === null ? 'cancelled' : sentFiles.open(copy, file.mime);
  },
  save: async (file) => {
    if (sentFiles === null) return share(file);
    const stayed = whoIsHere();
    const copy = await copyOf(file, stayed);
    if (copy === null) return 'cancelled';
    let kept: Awaited<ReturnType<SentFilesModule['save']>>;
    try {
      kept = await sentFiles.save(copy, file.name, file.mime);
    } finally {
      // It is where the person saved it now; after they left, a copy here is the next person's.
      if (stayed()) clearSentFiles();
    }
    // An older Android keeps it through the share sheet (Files, Drive).
    return kept === 'unsupported' ? share(file, stayed) : SAVED[kept];
  },
  share: (file) => share(file),
};

/** What fails on a full phone fails again however often it is tried: that is said instead. */
const told =
  (step: (file: Given) => Promise<StaffChatHanded>) =>
  (file: Given): Promise<StaffChatHanded> =>
    step(file).catch((error: unknown) => {
      if (phoneFull()) return 'noRoom';
      throw error;
    });

export const expoChatFiles: ChatFilePlatform = {
  pickDocument: pickChatDocument,
  pickVideo: pickSavedVideo,
  drop: (uri) => {
    const file = new File(uri);
    if (file.exists) file.delete();
  },
  hand: { open: told(hand.open), save: told(hand.save), share: told(hand.share) },
  forget: () => {
    personLeft();
    letGo();
    void sentFiles?.close?.().catch(() => undefined);
    clearSentFiles();
  },
};
