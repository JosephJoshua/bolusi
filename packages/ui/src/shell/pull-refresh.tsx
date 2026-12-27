/**
 * Pulling a page down to refresh it, handed from the app shell to whatever scrolls the page: the
 * `AppShell` of a place's top level, or the `List` inside it. A record, a step, a sheet or a dialog
 * takes none, so a drag there never reads as asking for news.
 */
import { createContext, useContext, type ReactElement, type ReactNode } from 'react';
import { Platform, RefreshControl, type RefreshControlProps } from 'react-native';

import { color } from '../tokens.js';

export interface PullRefresh {
  readonly refreshing: boolean;
  readonly onRefresh: () => void;
}

const PullRefreshContext = createContext<PullRefresh | null>(null);

export function PullRefreshProvider({
  value,
  children,
}: {
  readonly value: PullRefresh | null;
  readonly children: ReactNode;
}): React.JSX.Element {
  return <PullRefreshContext.Provider value={value}>{children}</PullRefreshContext.Provider>;
}

export function usePullRefresh(): PullRefresh | null {
  return useContext(PullRefreshContext);
}

/** What a scroller takes as `refreshControl`. None on the web, where the browser has its own. */
export function pullControl(
  pull: PullRefresh | null,
): ReactElement<RefreshControlProps> | undefined {
  if (pull === null || Platform.OS === 'web') return undefined;
  return (
    <RefreshControl
      refreshing={pull.refreshing}
      onRefresh={pull.onRefresh}
      colors={[color.primary]}
      tintColor={color.primary}
    />
  );
}
