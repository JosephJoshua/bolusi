// Acting on another store from the device in front of you (a store visit, owner decision 2026-12-09):
// an owner of several stores opens another one's Perlu dicek and Kas live, answers its requests and
// checks there, and comes back. The app binds the visit (device person-access `visit`); the phone and
// the PC draw this state, whose rules live here once.
import { useCallback, useEffect, useRef, useState } from 'react';

import { useLive } from './charts.js';

export interface VisitStore {
  readonly id: string;
  readonly name: string;
  /** It has closed: only what is still owed there can be settled (owner, 2026-12-27). */
  readonly closed?: boolean | undefined;
}

/** What the app gives the screens: the device's own store, the one open, and how to move. */
export interface StoreVisits {
  /** The store this device belongs to. */
  readonly home: VisitStore;
  /** The other store open now; null at home. */
  readonly visiting: VisitStore | null;
  /** The other stores this person may open from here, read from the device. */
  readonly others: () => Promise<readonly VisitStore[]>;
  /** Opens another store's records, read from the server; it needs internet. */
  readonly visit: (store: VisitStore) => Promise<VisitOutcome>;
  /** Back to the device's own store. */
  readonly leave: () => Promise<void>;
}

export type VisitOutcome = 'opened' | 'offline' | 'failed';

/** No other store to open: the switch's rules run on nothing and it is not drawn. */
export const NO_STORE_VISITS: StoreVisits = {
  home: { id: '', name: '' },
  visiting: null,
  others: () => Promise.resolve([]),
  visit: () => Promise.resolve('failed'),
  leave: () => Promise.resolve(),
};

export type StoreList =
  | { readonly status: 'loading' }
  | { readonly status: 'ready'; readonly stores: readonly VisitStore[] };

export interface StoreSwitch {
  /** The store whose records are shown. */
  readonly current: VisitStore;
  /** This device's own store. */
  readonly home: VisitStore;
  readonly visiting: boolean;
  /** Home first, then every other store this person may open. */
  readonly list: StoreList;
  /** The store being opened now. */
  readonly opening: string | null;
  /** Why the last store did not open; null when it did or nothing was tried. */
  readonly problem: 'offline' | 'failed' | null;
  readonly choose: (store: VisitStore) => void;
  readonly leave: () => void;
  /** The problem was read: it goes. */
  readonly dismiss: () => void;
}

/**
 * The store switch: the stores to pick from (read when it is shown), opening one, and going back.
 * `onMoved` runs once the screens show another store, so the place can close its picker.
 */
export function useStoreSwitch(visits: StoreVisits, onMoved: () => void): StoreSwitch {
  const [list, setList] = useState<StoreList>({ status: 'loading' });
  const [opening, setOpening] = useState<string | null>(null);
  const [problem, setProblem] = useState<'offline' | 'failed' | null>(null);
  const live = useLive();
  const moved = useRef(onMoved);
  moved.current = onMoved;
  useEffect(() => {
    void visits.others().then(
      (others) => {
        if (live.current) setList({ status: 'ready', stores: [visits.home, ...others] });
      },
      () => {
        if (live.current) setList({ status: 'ready', stores: [visits.home] });
      },
    );
  }, [visits, live]);

  const leave = useCallback(() => {
    setProblem(null);
    void visits.leave().then(() => moved.current());
  }, [visits]);

  const choose = useCallback(
    (store: VisitStore) => {
      if (opening !== null) return;
      const current = visits.visiting ?? visits.home;
      if (store.id === current.id) {
        moved.current();
        return;
      }
      setProblem(null);
      if (store.id === visits.home.id) {
        leave();
        return;
      }
      setOpening(store.id);
      void visits.visit(store).then(
        (outcome) => {
          if (!live.current) return;
          setOpening(null);
          if (outcome === 'opened') moved.current();
          else setProblem(outcome);
        },
        () => {
          if (!live.current) return;
          setOpening(null);
          setProblem('failed');
        },
      );
    },
    [opening, visits, leave],
  );

  return {
    current: visits.visiting ?? visits.home,
    home: visits.home,
    visiting: visits.visiting !== null,
    list,
    opening,
    problem,
    choose,
    leave,
    dismiss: () => setProblem(null),
  };
}
