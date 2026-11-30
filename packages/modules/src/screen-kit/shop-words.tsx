// The business's search words on a screen: the shop vocabulary and the owner's own groups, for the
// searches a screen runs itself (a list read whole, a filter's options). The repair runtime carries
// the words' port, and its provider keeps them live here; query handlers read them through
// `shopSynonyms(qctx)` instead.
import {
  DEFAULT_SYNONYMS,
  platformModule,
  synonymsWith,
  type ModulePort,
  type Synonyms,
} from '@bolusi/core';
import { createContext, useContext, useMemo, type ReactNode } from 'react';

import { useLiveQuery, type LiveSource } from './live.js';

/** The platform's search-words read and save, the only platform calls a screen makes. */
export const searchWordsOperations = {
  queries: { searchWords: platformModule.queries.searchWords },
  commands: { changeSearchWords: platformModule.commands.changeSearchWords },
} as const;

/** Read the owner's search words and, for the main owner, save them; live across syncs. */
export type SearchWordsPort = ModulePort<typeof searchWordsOperations> & LiveSource;

const ShopWordsContext = createContext<Synonyms>(DEFAULT_SYNONYMS);

/** The shop vocabulary plus the owner's words read through `port`, for every screen inside. */
export function ShopWordsProvider({
  port,
  children,
}: {
  readonly port: SearchWordsPort;
  readonly children: ReactNode;
}): React.JSX.Element {
  const read = useLiveQuery(port, (rt) => rt.query('searchWords', {}), 'platform.searchWords');
  // Every change anywhere re-reads the row; the synonyms are rebuilt only when the words differ.
  const saved = JSON.stringify(read.status === 'ready' ? (read.data.rows[0]?.groups ?? []) : []);
  const synonyms = useMemo(() => synonymsWith(JSON.parse(saved) as string[][]), [saved]);
  return <ShopWordsContext.Provider value={synonyms}>{children}</ShopWordsContext.Provider>;
}

/** The synonyms a screen's own search uses; the shop vocabulary until the owner's words load. */
export function useShopSynonyms(): Synonyms {
  return useContext(ShopWordsContext);
}
