// The confirm before a step drops what the user has filled in. Its sheet goes in the screen's
// `overlay` slot, never inside the scrolling content (AppShell's overlay docs).
import { ConfirmSheet } from '@bolusi/ui';
import { useEffect, useRef, useState, type ReactNode } from 'react';

import type { DiscardGuard } from '../action.js';
import { useStepGuard } from './leave-step.js';

/** Already-localized copy for the sheet. */
export interface DiscardCopy {
  readonly title: string;
  readonly message: string;
  readonly confirm: string;
  readonly keep: string;
}

/**
 * Leaving a step with unsaved input asks first, from the header back and from hardware back
 * (which presses the header back) alike, and so does a jump elsewhere. Returns the leave to call
 * and the sheet to pass as the screen's overlay.
 */
export function useDiscardConfirm({
  dirty,
  copy,
  onRegisterDiscardGuard,
  onDiscard,
  testID,
}: {
  readonly dirty: boolean;
  readonly copy: DiscardCopy;
  /** A place that asks before leaving its step by itself; every confirm is in `leaveStep` already. */
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
  /** The person chose to drop what they filled in, whichever back they used. */
  readonly onDiscard?: (() => void) | undefined;
  readonly testID: string;
}): { readonly requestLeave: DiscardGuard; readonly overlay: ReactNode } {
  const [pending, setPending] = useState<(() => void) | null>(null);
  // The person said to drop it: closing the step on the way out does not ask again.
  const dropping = useRef(false);
  const requestLeave: DiscardGuard = (proceed) => {
    if (dirty && !dropping.current) setPending(() => proceed);
    else proceed();
  };
  const registerStep = useStepGuard();
  useEffect(() => {
    const guard: DiscardGuard | null = dirty ? (proceed) => setPending(() => proceed) : null;
    registerStep(guard);
    onRegisterDiscardGuard?.(guard);
    return () => {
      registerStep(null);
      onRegisterDiscardGuard?.(null);
    };
  }, [dirty, registerStep, onRegisterDiscardGuard]);
  const overlay =
    pending === null ? null : (
      <ConfirmSheet
        title={copy.title}
        message={copy.message}
        confirmLabel={copy.confirm}
        onConfirm={() => {
          setPending(null);
          // The user said to drop it: a parent whose leave asks this guard must not ask again.
          registerStep(null);
          onRegisterDiscardGuard?.(null);
          onDiscard?.();
          dropping.current = true;
          pending();
          dropping.current = false;
        }}
        cancelLabel={copy.keep}
        onCancel={() => setPending(null)}
        testID={`${testID}.discard`}
      />
    );
  return { requestLeave, overlay };
}
