// The sales screens' runtime port (04 §7), as pay's: screens read and write through the module's
// commands and queries, which the platform binds over the composed runtime.
import type { ReactNode } from 'react';

import type { ModulePort } from '@bolusi/core';

import {
  createRuntimeContext,
  useLiveQuery,
  type LiveSource,
  type QueryState,
} from '../screen-kit/index.js';

import type { SalesModule } from './manifest.js';

/** The sales module's port as the platform binds it. */
export type SalesPort = ModulePort<SalesModule>;

export interface SalesRuntime extends SalesPort, LiveSource {}

const SalesRuntimeContext = createRuntimeContext<SalesRuntime>('sales');

/** Provides the sales runtime; with none (an app or build without selling) it passes through. */
export function SalesRuntimeProvider({
  runtime,
  children,
}: {
  readonly runtime: SalesRuntime | null;
  readonly children: ReactNode;
}): React.JSX.Element {
  if (runtime === null) return <>{children}</>;
  return <SalesRuntimeContext.Provider runtime={runtime}>{children}</SalesRuntimeContext.Provider>;
}

export const useSalesRuntime = SalesRuntimeContext.useRuntime;
/** The sales runtime where the app provides one (another module's screen), else null. */
export const useOptionalSalesRuntime = SalesRuntimeContext.useOptionalRuntime;

/** A sales read kept live across local and pulled changes (04 §7). */
export function useSalesQuery<TData>(
  run: (runtime: SalesRuntime) => Promise<TData>,
  key: string,
): QueryState<TData> {
  return useLiveQuery(useSalesRuntime(), run, key);
}
