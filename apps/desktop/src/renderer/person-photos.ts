// Profile photos in the window: the core fetches and keeps them, the window shows them.
import type { ChatAnswer } from '@bolusi/device/bootstrap/chat-transport';
import type { KeptPersonPhoto, PersonPhotoStore } from '@bolusi/device/bootstrap/person-photos';
import {
  createPersonPhotos,
  type PersonPhotoPeople,
  type PersonPhotos,
} from '@bolusi/device/models/person-photos';
import type { PersonPhoto, PersonPhotoChanged } from '@bolusi/schemas';

import type { CoreClient } from './core-client.js';

const OFFLINE = { ok: false, reason: 'offline' } as const;

/** A call the core could not make, or does not know (older than this window), is no connection. */
const answered = <T>(call: Promise<ChatAnswer<T> | undefined>): Promise<ChatAnswer<T>> =>
  call.then(
    (answer) => answer ?? OFFLINE,
    () => OFFLINE,
  );

export function createWindowPersonPhotos(
  client: CoreClient,
  userId: string,
  people: PersonPhotoPeople,
): PersonPhotos {
  const store: PersonPhotoStore = {
    kept: async () =>
      (await client.call<readonly KeptPersonPhoto[] | undefined>('people.photosKept', userId)) ??
      [],
    photo: (personId, version) =>
      answered(
        client.call<ChatAnswer<PersonPhoto> | undefined>('people.photo', userId, personId, version),
      ),
    keepOnly: (personIds) => client.call<void>('people.keepOnly', userId, personIds),
    setOwn: (jpeg) =>
      answered(
        client.call<ChatAnswer<PersonPhotoChanged> | undefined>('people.setPhoto', userId, jpeg),
      ),
    remove: (personId) =>
      answered(
        client.call<ChatAnswer<PersonPhotoChanged> | undefined>(
          'people.removePhoto',
          userId,
          personId,
        ),
      ),
  };
  return createPersonPhotos({ userId, store, people, now: () => Date.now() });
}
