/** The app, and "Latihan" in its place while the person signed in is practising. */
import { practiceNameOf, PRACTICE_STORE_NAME, usePractice } from '@bolusi/modules/repair/practice';
import { PracticeBar, type PracticeStart } from '@bolusi/modules/repair/screens';
import { systemClock } from '@bolusi/device/ports/clock';
import { useEffect, useMemo, useState } from 'react';

import App, { type AppProps } from '../../App.js';

interface Practising {
  readonly userId: string;
  readonly start: PracticeStart;
}

export function AppWithPractice(props: AppProps): React.JSX.Element {
  const [practising, setPractising] = useState<Practising | null>(null);
  const signedIn = props.locked ? null : (props.session?.userId ?? null);
  // A lock, someone else signing in, or a tapped notification (it is about the real store) ends it.
  const goesOn =
    practising !== null &&
    practising.userId === signedIn &&
    (props.pushRoute === null || props.pushRoute === undefined);
  useEffect(() => {
    if (!goesOn) setPractising(null);
  }, [goesOn]);
  if (goesOn) {
    return <PracticeApp {...props} start={practising.start} onLeave={() => setPractising(null)} />;
  }
  return (
    <App
      {...props}
      onPractice={
        signedIn === null ? undefined : (start) => setPractising({ userId: signedIn, start })
      }
    />
  );
}

const nothing = (): void => undefined;
const nothingDone = (): Promise<void> => Promise.resolve();

/**
 * The same screens over the made-up store. Only what the phone itself is (its language, its state)
 * comes from the real app; everything that reads or writes the store or the person stays behind.
 */
function PracticeApp({
  start,
  onLeave,
  ...real
}: AppProps & {
  readonly start: PracticeStart;
  readonly onLeave: () => void;
}): React.JSX.Element {
  const practice = usePractice(start, real.clock ?? systemClock.now);
  const me = real.users?.find((user) => user.id === real.session?.userId);
  const users = useMemo(
    () => (me === undefined ? [] : [{ ...me, id: practice.userId }]),
    [me, practice.userId],
  );
  const names = useMemo(() => {
    const nameOf = practiceNameOf(practice.userId, me?.name ?? '');
    return { [practice.userId]: nameOf(practice.userId) ?? '' };
  }, [practice.userId, me?.name]);
  const [deviceDrafts, setDeviceDrafts] = useState<Readonly<Record<string, unknown>>>({});
  return (
    <App
      practice={{
        bar: (topInset) => (
          <PracticeBar practice={practice} onLeave={onLeave} topInset={topInset} />
        ),
        onLeave,
      }}
      device={real.device}
      users={users}
      usersError={null}
      names={names}
      pinRow={() => null}
      now={real.now}
      clock={real.clock}
      session={{ userId: practice.userId }}
      locked={false}
      repair={practice.runtime}
      deviceDrafts={deviceDrafts}
      onDeviceDraftChange={(moduleId, draft) =>
        setDeviceDrafts((drafts) => ({ ...drafts, [moduleId]: draft }))
      }
      sync={real.sync}
      onSyncNow={nothing}
      onRetryMedia={nothing}
      onRetryUsers={nothing}
      onSubmitPin={nothing}
      onChangePin={nothingDone}
      canUnlock={false}
      listPinTargets={() => Promise.resolve([])}
      onClearLockout={nothingDone}
      canReset={false}
      onResetPin={nothingDone}
      onSelectLocale={nothing}
      locale={real.locale}
      deviceInfo={{ ...real.deviceInfo, storeName: PRACTICE_STORE_NAME, storeKind: 'store' }}
      enrollment={real.enrollment}
    />
  );
}
