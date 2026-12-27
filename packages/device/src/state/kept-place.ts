// Where a person was in the web app, kept for a reload of its page: the browser starts the whole app
// again, and whoever signs in next is back where they were. It lasts as long as the tab does, and
// only the same person gets it back. It names a place and a record's id, never what is in them.

export interface PlaceKeeping {
  /** Where this person was, or null: nobody was anywhere, or it was someone else. */
  readonly read: (personId: string) => unknown;
  readonly keep: (personId: string, place: unknown) => void;
}

const KEY = 'bolusi.place';

export function placeKeeping(storage: Pick<Storage, 'getItem' | 'setItem'>): PlaceKeeping {
  return {
    read: (personId) => {
      try {
        const kept = JSON.parse(storage.getItem(KEY) ?? 'null') as {
          readonly personId?: unknown;
          readonly place?: unknown;
        } | null;
        return kept?.personId === personId ? (kept.place ?? null) : null;
      } catch {
        return null;
      }
    },
    keep: (personId, place) => {
      try {
        storage.setItem(KEY, JSON.stringify({ personId, place }));
      } catch {
        // A browser that keeps nothing: a reload starts on the person's first page.
      }
    },
  };
}
