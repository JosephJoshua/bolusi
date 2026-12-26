// Who reads again once a page was pulled down and the device has synced: every open read.
const pulled = new Set<() => void>();

/** Calls `listener` each time a pull has brought what is new; returns the way to stop. */
export function onPulled(listener: () => void): () => void {
  pulled.add(listener);
  return () => {
    pulled.delete(listener);
  };
}

export function tellPulled(): void {
  for (const listener of [...pulled]) listener();
}
