/** The four screen states (design-system §5) a live read can be in (`useLiveQuery`). */
export type QueryState<TData> =
  | { readonly status: 'loading' }
  /** A `PERMISSION_DENIED` read: the Unauthorized state, never an empty list (FR-1036). */
  | { readonly status: 'unauthorized' }
  | { readonly status: 'error'; readonly code: string }
  | { readonly status: 'ready'; readonly data: TData };
