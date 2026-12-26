import { useEffect, useRef } from 'react';

/** Runs `forget` each time the person here (null for nobody) locks, leaves or changes to another. */
export function useOnLeave(userId: string | null, forget: (() => void) | undefined): void {
  const now = useRef(forget);
  now.current = forget;
  useEffect(() => (userId === null ? undefined : () => now.current?.()), [userId]);
}
