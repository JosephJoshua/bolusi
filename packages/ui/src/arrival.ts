/**
 * Whether this device is still bringing in the store's data for the first time (a new phone or PC
 * right after setup). Until then an empty list is not news: the rows are on their way, so lists show
 * their loading rows instead of "Belum ada …" (design guide §7). Set by the app from its sync state
 * (`setDataArriving`), read by `List` and the PC's `DataTable`. Platform-free, so both share it.
 *
 * Offline before that first sync, nothing is arriving: lists then say they are empty, and the sync
 * banner says why. When the syncs that should bring the data fail (`stalled`), a list or page
 * that would otherwise only load says so in words.
 */
import { useSyncExternalStore } from 'react';

let arriving = false;
let stalled = false;
const listeners = new Set<() => void>();

export function setDataArriving(next: boolean, nextStalled = false): void {
  if (next === arriving && nextStalled === stalled) return;
  arriving = next;
  stalled = nextStalled;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const read = (): boolean => arriving;

export function useDataArriving(): boolean {
  return useSyncExternalStore(subscribe, read, read);
}

const readStalled = (): boolean => stalled;

/** The data is still to come, but the syncs that should bring it are failing. */
export function useDataStalled(): boolean {
  return useSyncExternalStore(subscribe, readStalled, readStalled);
}
