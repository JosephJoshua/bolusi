// The faces a signed-in person sees (product-scope.md, "Internal chat"): whose photo is known, and
// the picture of each once a screen shows that person. The chat's list of people says who has one;
// until it is read, and with no connection, the photos kept on this device stand.
import type { ChatPerson } from '@bolusi/schemas';

import type { ChatFailure } from '../bootstrap/chat-transport.js';
import type { PersonPhotoStore } from '../bootstrap/person-photos.js';

/** The people the photos follow: the chat controller, as far as this needs it. */
export interface PersonPhotoPeople {
  state(): { readonly people: ReadonlyMap<string, ChatPerson> };
  subscribe(listener: () => void): () => void;
  /** Reads the list again, and lets go of an answer asked for before now. */
  peopleChanged(): void;
}

export interface PersonPhotos {
  /** The person's photo as a data uri, null while there is none here. */
  photoOf(userId: string): string | null;
  /** Someone's avatar is on screen: their photo is fetched if it is not here. */
  want(userId: string): void;
  /** Whether the person has a photo, though it may not be here yet. */
  has(userId: string): boolean;
  subscribe(listener: () => void): () => void;
  setOwn(jpeg: string): Promise<'done' | ChatFailure>;
  remove(userId: string): Promise<'done' | ChatFailure>;
}

/** How long before a photo that could not be fetched is asked for again. */
const RETRY_MS = 60_000;

export function createPersonPhotos(deps: {
  readonly userId: string;
  readonly store: PersonPhotoStore;
  readonly people: PersonPhotoPeople;
  readonly now: () => number;
}): PersonPhotos {
  const listeners = new Set<() => void>();
  const tell = (): void => {
    for (const listener of listeners) listener();
  };
  /** The versions kept here, before the server's list of people is read. */
  let kept: ReadonlyMap<string, string> = new Map();
  /** What the person just changed, until a list of people asked for after it says it too. */
  const changed = new Map<string, string | null>();
  const shown = new Map<string, { readonly version: string; readonly uri: string }>();
  const wanted = new Set<string>();
  /** When a version last failed to come, by its person and version. */
  const failed = new Map<string, number>();
  let fetching = false;
  let listed: ReadonlyMap<string, ChatPerson> = new Map();

  const versionOf = (userId: string): string | null => {
    const mine = changed.get(userId);
    if (mine !== undefined) return mine;
    if (listed.size === 0) return kept.get(userId) ?? null;
    return listed.get(userId)?.photo ?? null;
  };
  const missing = (userId: string): string | null => {
    const version = versionOf(userId);
    if (version === null || shown.get(userId)?.version === version) return null;
    const lost = failed.get(`${userId}:${version}`);
    return lost !== undefined && deps.now() - lost < RETRY_MS ? null : version;
  };

  // One at a time: a list full of faces must not hold the line from what people are doing.
  const fetchWanted = async (): Promise<void> => {
    if (fetching) return;
    fetching = true;
    try {
      for (;;) {
        const userId = [...wanted].find((one) => missing(one) !== null);
        if (userId === undefined) return;
        const version = missing(userId) ?? '';
        const answer = await deps.store
          .photo(userId, version)
          .catch(() => ({ ok: false, reason: 'failed' }) as const);
        if (answer.ok) {
          // The server hands out the newest, which may be newer than the list: shown as asked for.
          shown.set(userId, { version, uri: `data:image/jpeg;base64,${answer.value.jpeg}` });
          tell();
        } else {
          failed.set(`${userId}:${version}`, deps.now());
        }
      }
    } finally {
      fetching = false;
    }
  };

  const readPeople = (): void => {
    const { people } = deps.people.state();
    if (people === listed) {
      // Something else in the chats moved, as after a sync: a good time for what failed before.
      void fetchWanted();
      return;
    }
    listed = people;
    changed.clear();
    if (people.size > 0) {
      const having = [...people.values()].filter((one) => one.photo !== undefined);
      void deps.store.keepOnly(having.map((one) => one.userId)).catch(() => undefined);
    }
    tell();
    void fetchWanted();
  };

  void deps.store
    .kept()
    .catch(() => [])
    .then((rows) => {
      kept = new Map(rows.map((row) => [row.userId, row.version]));
      if (kept.size === 0 || listed.size > 0) return;
      tell();
      void fetchWanted();
    });

  // The chats are followed while someone looks, so nothing is left behind once they lock.
  let stop: (() => void) | null = null;

  return {
    photoOf: (userId) => (versionOf(userId) === null ? null : (shown.get(userId)?.uri ?? null)),
    want(userId) {
      wanted.add(userId);
      void fetchWanted();
    },
    has: (userId) => versionOf(userId) !== null,
    subscribe(listener) {
      listeners.add(listener);
      if (stop === null) {
        stop = deps.people.subscribe(readPeople);
        readPeople();
      }
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) {
          stop?.();
          stop = null;
        }
      };
    },
    async setOwn(jpeg) {
      const answer = await deps.store.setOwn(jpeg);
      if (!answer.ok) return answer.reason;
      const { version } = answer.value;
      changed.set(deps.userId, version);
      if (version !== null) {
        shown.set(deps.userId, { version, uri: `data:image/jpeg;base64,${jpeg}` });
      }
      deps.people.peopleChanged();
      tell();
      return 'done';
    },
    async remove(userId) {
      const answer = await deps.store.remove(userId);
      if (!answer.ok) return answer.reason;
      changed.set(userId, null);
      deps.people.peopleChanged();
      tell();
      return 'done';
    },
  };
}
