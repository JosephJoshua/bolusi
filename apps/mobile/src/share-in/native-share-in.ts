// Pictures, videos, documents and words another app shares into Bolusi (expo-sharing's share target
// and iOS share extension). Each file is copied at once into a folder of the app's own, since the
// leave to read it ends with the share; the folder is emptied as the app starts. Only the raw
// payloads are read: resolving them would fetch a shared link from here. Native only, and not
// device-verified here.
import { requireOptionalNativeModule } from 'expo';
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { Linking, Platform } from 'react-native';

import { clipLengthMs } from '@bolusi/device/media/video-length';

import { photoOf } from '../media/native-gallery.js';
import { phoneFull } from '../media/phone-room.js';
import type { PhoneShareIn } from './keeper.js';
import {
  isFileAddress,
  SHARED_MOST,
  SHARED_TOTAL_BYTES,
  sharedMostBytes,
  type SharedIn,
  type SharedPiece,
} from './share-in.js';

/** The part of `modules/sent-files` that a share is read by: all of it on Android, a clip on iOS. */
interface ShareReading {
  hasShare?(): boolean;
  takeShare?(): Promise<{ readonly text: string | null; readonly uris: readonly string[] } | null>;
  aboutShared?(uri: string): Promise<{
    readonly name: string | null;
    readonly mime: string | null;
  } | null>;
  copyShared?(uri: string, to: string, most: number): Promise<boolean>;
  toMp4?(uri: string, to: string): Promise<void>;
}
const native = requireOptionalNativeModule<ShareReading>('SentFiles');

const FOLDER = 'shared-in';
const root = (): Directory => new Directory(Paths.cache, FOLDER);
const folderOf = (id: string): Directory => new Directory(Paths.cache, FOLDER, id);

const lastPart = (uri: string): string | null => {
  const part = uri.split('/').pop() ?? '';
  try {
    return decodeURIComponent(part) || null;
  } catch {
    return part || null;
  }
};

interface Found {
  readonly words: readonly string[];
  readonly files: readonly { readonly uri: string; readonly mime: string | null }[];
}

/**
 * What was shared, once: the same share is handed over again until it is cleared. On Android the
 * share itself is read, since expo-sharing calls every text file words; of it only the kind each
 * file goes by is taken, for one whose own app does not say.
 */
async function takeRaw(): Promise<Found | null> {
  const payloads = Sharing.getSharedPayloads();
  Sharing.clearSharedPayloads();
  if (Platform.OS === 'android') {
    const share = (await native?.takeShare?.()) ?? null;
    if (share === null) return null;
    const kinds = new Map(payloads.map(({ value, mimeType }) => [value, mimeType ?? null]));
    return {
      words: share.text === null ? [] : [share.text],
      // expo-sharing knows nothing of a file that came as plain text.
      files: share.uris.map((uri) => ({ uri, mime: kinds.get(uri) ?? 'text/plain' })),
    };
  }
  if (payloads.length === 0) return null;
  const isWords = ({ shareType, value }: Sharing.SharePayload): boolean =>
    (shareType === 'text' || shareType === 'url') && !isFileAddress(value);
  return {
    words: payloads.filter(isWords).map(({ value }) => value),
    files: payloads
      .filter((one) => !isWords(one))
      .map(({ value, mimeType }) => ({ uri: value, mime: mimeType ?? null })),
  };
}

type Copied = 'copied' | 'tooBig';

/** Copies one file, `most` bytes of it at most; rejects for one that may not or cannot be read. */
async function copyIn(uri: string, to: File, most: number): Promise<Copied> {
  if (Platform.OS === 'android') {
    if (native?.copyShared === undefined) throw new Error('nothing to read a share by');
    return (await native.copyShared(uri, to.uri, most)) ? 'copied' : 'tooBig';
  }
  // The share extension's copies, in the app group.
  if (!uri.startsWith('file://') || !uri.includes('/Shared/AppGroup/')) {
    throw new Error('not a shared file');
  }
  const from = new File(uri);
  try {
    if (from.size > most) return 'tooBig';
    await from.copy(to);
    return 'copied';
  } finally {
    // It would stay in the app group for good.
    if (from.exists) from.delete();
  }
}

/** The shares taken and not yet dropped. */
const held = new Set<string>();
/**
 * The clips written anew, by the address each came from: the sheet asks again after a lock, also
 * while the first writing still runs. The original stays until the share is dropped.
 */
const clips = new Map<string, Promise<string>>();
let taking = 0;
let shares = 0;

async function writeClip(uri: string, toMp4: NonNullable<ShareReading['toMp4']>): Promise<string> {
  const clip = new File(`${uri}.mp4`);
  if (clip.exists) clip.delete();
  await toMp4(uri, clip.uri);
  return clip.uri;
}

async function take(): Promise<SharedIn | null> {
  const found = await takeRaw();
  if (found === null) return null;
  const id = `${String(Date.now())}-${String((shares += 1))}`;
  const dir = folderOf(id);
  dir.create({ intermediates: true });
  const pieces: SharedPiece[] = [];
  const unread: (string | null)[] = [];
  const tooBig: SharedIn['tooBig'][number][] = [];
  let room = SHARED_TOTAL_BYTES;
  for (const [at, { uri, mime: said }] of found.files.entries()) {
    if (at >= SHARED_MOST) {
      if (Platform.OS === 'ios') await copyIn(uri, new File(dir, 'left'), 0).catch(() => undefined);
      continue;
    }
    const about = Platform.OS === 'android' ? await native?.aboutShared?.(uri) : null;
    const name = Platform.OS === 'ios' ? lastPart(uri) : (about?.name ?? null);
    const mime = about?.mime ?? said;
    // An iPhone's clip is written anew, smaller, before its size is judged.
    const anew = Platform.OS === 'ios' && mime?.startsWith('video/') === true;
    const own = anew ? Number.MAX_SAFE_INTEGER : sharedMostBytes(name, mime);
    const most = anew ? own : Math.min(own, room);
    try {
      const copy = new File(dir, String(at));
      if ((await copyIn(uri, copy, most)) === 'copied') {
        if (!anew) room -= copy.size;
        pieces.push({ uri: copy.uri, name, mime });
      } else {
        const together = most < own;
        tooBig.push({ name, most: together ? SHARED_TOTAL_BYTES : own, together });
      }
    } catch {
      unread.push(name);
    }
  }
  const text = found.words.filter((words) => !isFileAddress(words)).join('\n');
  return { id, text, pieces, unread, tooBig, leftOut: found.files.length > SHARED_MOST };
}

/**
 * Whether something shared in waits to be taken, sent or let go: the app does not restart then,
 * since what was taken is not handed over again.
 */
export function shareWaits(): boolean {
  if (held.size > 0 || taking > 0) return true;
  try {
    return Platform.OS === 'android'
      ? (native?.hasShare?.() ?? false)
      : Sharing.getSharedPayloads().length > 0;
  } catch {
    // A build without the share target has nothing waiting.
    return false;
  }
}

export const expoShareIn: PhoneShareIn = {
  photo: photoOf,
  subscribe(heard) {
    let live = true;
    let last: Promise<void> = Promise.resolve();
    const look = (): void => {
      last = last.then(async () => {
        taking += 1;
        try {
          const share = await take();
          if (share !== null && live) {
            held.add(share.id);
            heard(share);
          }
        } catch {
          // A build without the share target has nothing to hear.
        } finally {
          taking -= 1;
        }
      });
    };
    const before = root();
    if (before.exists) before.delete();
    look();
    // Both systems open the app by this link when something is shared into it.
    const link = Linking.addEventListener('url', ({ url }) => {
      if (url.includes('://expo-sharing')) look();
    });
    return () => {
      live = false;
      link.remove();
    };
  },
  full: phoneFull,
  sizeOf: (uri) => Promise.resolve(new File(uri).size),
  lengthOf: (uri) => {
    const file = new File(uri);
    const open = file.open();
    return clipLengthMs((offset, length) => {
      open.offset = offset;
      return Promise.resolve(open.readBytes(length));
    }, file.size).finally(() => open.close());
  },
  async playable(uri) {
    if (Platform.OS !== 'ios') return uri;
    if (native?.toMp4 === undefined) return null;
    const before = clips.get(uri);
    if (before !== undefined) {
      const written = await before.catch(() => null);
      // Written once more where the phone stopped it, or where a send that a lock cut took the clip.
      if (written !== null && new File(written).exists) return written;
      if (clips.get(uri) === before) clips.delete(uri);
    }
    const now = clips.get(uri) ?? writeClip(uri, native.toMp4);
    clips.set(uri, now);
    return now;
  },
  drop: ({ id }) => {
    held.delete(id);
    const dir = folderOf(id);
    for (const uri of clips.keys()) if (uri.startsWith(`${dir.uri}/`)) clips.delete(uri);
    if (dir.exists) dir.delete();
  },
};
