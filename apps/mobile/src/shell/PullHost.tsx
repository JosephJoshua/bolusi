// Lets every place's top level be pulled down to sync the phone and read the page again.
import { usePullToRefresh } from '@bolusi/modules/screen-kit';
import { PullRefreshProvider } from '@bolusi/ui';

export function PullHost({
  sync,
  children,
}: {
  /** Absent where nothing syncs, or not yet: pages are not pulled down. */
  readonly sync: (() => Promise<string | null>) | undefined;
  readonly children: React.ReactNode;
}): React.JSX.Element {
  // The pages stand in one place whether or not the phone syncs yet, so none is built anew (and
  // loses what is being typed) when syncing starts.
  return <PullRefreshProvider value={usePullToRefresh(sync)}>{children}</PullRefreshProvider>;
}
