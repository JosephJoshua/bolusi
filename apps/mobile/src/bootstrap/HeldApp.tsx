/**
 * The app, through a lock (SEC-AUTH-08). When the phone locks, the screens of the person who was
 * working stay mounted out of sight, so a count or a form is as they left it once their PIN brings
 * them back. Out of sight is out of reach: nothing is drawn, read out by a screen reader or
 * answered by back (`Shown`). The lock is an `App` of its own in front.
 *
 * They are dropped as soon as anyone else signs in, or the phone is no longer registered, and are
 * never held for someone whose screens show what this phone may not keep: that is dropped at the
 * lock (docs/architecture.md, the person store). Nothing here is written to disk.
 */
import { Shown } from '@bolusi/ui';
import { useEffect, useRef, useState, type ReactElement } from 'react';

import App, { type AppProps, type ShownPage } from '../../App.js';

interface Person {
  readonly userId: string;
  readonly props: AppProps;
  readonly keeps: boolean;
}

interface Slots {
  /** The `App` in front: the person's own, or the lock. */
  readonly front: number;
  /** One element, kept: a lock screen that redraws does not redraw what is behind it. */
  readonly held: {
    readonly key: number;
    readonly person: Person;
    readonly screens: ReactElement;
  } | null;
  /** Whose held screens are in front again, until the ones made for this sign-in are ready. */
  readonly back: Person | null;
  /** The last lock dropped the page that was open. */
  readonly dropped: boolean;
}

/** What the held screens go on with: as it was, less what a lock takes from the phone's memory. */
function whileLocked(props: AppProps): AppProps {
  return {
    ...props,
    held: true,
    capture: null,
    signature: null,
    scan: null,
    video: null,
    approval: null,
    pushRoute: null,
    onAnswerNotifications: null,
    ...(props.ownPhone === true
      ? {}
      : {
          chat: undefined,
          overview: undefined,
          assistant: undefined,
          staff: undefined,
          devices: undefined,
          aiLimits: undefined,
        }),
  };
}

/** Pages the shell leaves at any lock: a typed PIN or password, and the person's own pay. */
const LEFT_AT_LOCK: ReadonlySet<ShownPage> = new Set<ShownPage>([
  'changePin',
  'changePassword',
  'staffPins',
  'ownPay',
]);
/** Pages drawn from what `whileLocked` takes off a shared phone. */
const LEFT_ON_SHARED: ReadonlySet<ShownPage> = new Set<ShownPage>([
  'chat',
  'beranda',
  'assistant',
  'staff',
  'roles',
  'limits',
  'stores',
  'devices',
  'aiLimits',
  'idleLock',
  'missedRepairs',
]);

export function HeldApp({
  keepsThroughLock,
  ...props
}: AppProps & {
  /** Whether the person signed in sees here only what this phone keeps anyway. */
  readonly keepsThroughLock: boolean;
}): React.JSX.Element {
  const [slots, setSlots] = useState<Slots>({ front: 0, held: null, back: null, dropped: false });
  const signedIn = props.locked ? null : (props.session?.userId ?? null);
  const back = slots.back !== null && slots.back.userId === signedIn ? slots.back : null;
  // The runtimes are made again at each sign-in; until they are, the screens go on with theirs,
  // which act as the same person. Without them the screens would be taken away and remade.
  const live =
    back === null || props.repair !== undefined
      ? props
      : {
          ...props,
          repair: back.props.repair,
          notes: back.props.notes,
          stores: back.props.stores,
        };

  const working = useRef<Person | null>(null);
  useEffect(() => {
    working.current =
      signedIn === null
        ? null
        : { userId: signedIn, props: live, keeps: keepsThroughLock && live.repair !== undefined };
  });

  const page = useRef<ShownPage>('home');
  const [onPageShown] = useState(() => (shown: ShownPage): void => {
    page.current = shown;
  });

  let now = slots;
  if (signedIn !== null) {
    if (now.held !== null) {
      const { key, person } = now.held;
      now =
        person.userId === signedIn
          ? { front: key, held: null, back: person, dropped: false }
          : { ...now, held: null };
    }
    if (now.dropped) now = { ...now, dropped: false };
    if (now === slots && slots.back !== null && (back === null || props.repair !== undefined)) {
      now = { ...now, back: null };
    }
  } else if (props.device !== 'active' || !props.locked) {
    if (now.held !== null) now = { ...now, held: null };
  } else if (now.held === null && working.current !== null) {
    const person = working.current;
    // Written after the commit, so the next locked render does not take it up again.
    if (person.keeps) {
      const screens = <App {...whileLocked(person.props)} />;
      now = {
        front: now.front + 1,
        held: { key: now.front, person, screens },
        back: null,
        dropped:
          LEFT_AT_LOCK.has(page.current) ||
          (person.props.ownPhone !== true && LEFT_ON_SHARED.has(page.current)),
      };
    } else if (!now.dropped && person.props.repair !== undefined) {
      now = { ...now, back: null, dropped: true };
    }
  }
  if (now !== slots) setSlots(now);

  return (
    <>
      {[
        ...(slots.held === null
          ? []
          : [
              <Shown key={slots.held.key} when={false} testID="held-app">
                {slots.held.screens}
              </Shown>,
            ]),
        <Shown key={slots.front} when>
          <App
            {...live}
            keepsThroughLock={keepsThroughLock}
            lockDropped={slots.dropped}
            onPageShown={signedIn === null ? undefined : onPageShown}
          />
        </Shown>,
      ]}
    </>
  );
}
