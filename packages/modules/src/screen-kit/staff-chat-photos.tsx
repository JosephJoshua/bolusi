// Several photos at once for one staff chat message: chosen together, dropped or pasted. Each goes
// through the device's own keeping, one after another, so a weak phone never holds ten full pictures.
import { CHAT_MEDIA_MAX, documentMimeOf } from '@bolusi/schemas';
import { useCallback, useEffect, useRef, useState } from 'react';

import type { CapturedMedia } from './media.js';

/** A picture chosen but not yet kept: called, it is checked, made smaller and kept for sending. */
export type PhotoKeeper = () => Promise<CapturedMedia>;

/** A file dropped or pasted into a conversation. */
export type BroughtFile = Blob & { readonly name: string };

/** Why not all of what was chosen, dropped or pasted is with the message. */
export type StaffChatPhotoNote =
  /** More than a message holds: the first ones are kept. */
  | 'most'
  /** Not a kind of file the chat sends. */
  | 'notPhoto'
  /** A video or document beside photos or another one: it goes alone. */
  | 'oneFile'
  /** The message holds something no photo goes with, or an earlier message is being changed. */
  | 'blocked'
  /** What was added before is no longer on the device. */
  | 'gone';

/** The pictures taken in, the same as the PC's file window offers. */
const PICTURES: readonly string[] = ['image/jpeg', 'image/png', 'image/webp'];

/** Clips told by their type or, where the system knows none, by their name. */
const VIDEO = /^video\//;
const VIDEO_NAME = /\.(mp4|m4v|webm|mov|3gp|mkv|avi)$/i;

/**
 * What was dropped or pasted, told apart. A clip of a kind that is not sent is still a clip: what
 * keeps it says why it is not taken.
 */
export function sortBrought(files: readonly BroughtFile[]): {
  readonly pictures: readonly BroughtFile[];
  readonly videos: readonly BroughtFile[];
  readonly documents: readonly BroughtFile[];
  readonly others: number;
} {
  const pictures = files.filter((file) => PICTURES.includes(file.type));
  const rest = files.filter((file) => !pictures.includes(file));
  const videos = rest.filter(
    (file) => VIDEO.test(file.type) || (file.type === '' && VIDEO_NAME.test(file.name)),
  );
  const documents = rest.filter(
    (file) => !videos.includes(file) && documentMimeOf(file.name, file.type) !== null,
  );
  return {
    pictures,
    videos,
    documents,
    others: rest.length - videos.length - documents.length,
  };
}

export interface PhotoIntake {
  /** Something is still being kept: the message waits for it. */
  readonly busy: boolean;
  /** How many more photos the message holds. */
  readonly room: () => number;
  /** Keeps these in order, as many as there is room for; false when some had none. */
  readonly take: (keepers: readonly PhotoKeeper[]) => boolean;
  /** The message waits for this too (a document or a video being kept). */
  readonly waitFor: (work: Promise<unknown>) => void;
}

export function usePhotoIntake(
  held: number,
  add: (photo: CapturedMedia) => void,
  onFailed: () => void,
): PhotoIntake {
  const [coming, setComing] = useState(0);
  // Read at once by a second drop in the same moment, before anything is drawn again.
  const comingNow = useRef(0);
  const heldNow = useRef(held);
  heldNow.current = held;
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const count = useCallback((change: number) => {
    comingNow.current += change;
    if (live.current) setComing(comingNow.current);
  }, []);
  const room = useCallback(
    () => Math.max(0, CHAT_MEDIA_MAX - heldNow.current - comingNow.current),
    [],
  );
  const take = useCallback(
    (keepers: readonly PhotoKeeper[]) => {
      const taken = keepers.slice(0, room());
      count(taken.length);
      for (const keep of taken) {
        queue.current = queue.current.then(async () => {
          // Those not kept yet when the conversation is left are kept too: `add` puts them with
          // what waits in its field.
          try {
            add(await keep());
          } catch {
            onFailed();
          }
          count(-1);
        });
      }
      return taken.length === keepers.length;
    },
    [add, count, onFailed, room],
  );
  const waitFor = useCallback(
    (work: Promise<unknown>) => {
      count(1);
      const done = (): void => count(-1);
      work.then(done, done);
    },
    [count],
  );
  return { busy: coming > 0, room, take, waitFor };
}
