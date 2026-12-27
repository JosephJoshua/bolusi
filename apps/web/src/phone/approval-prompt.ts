// The approval PIN on the phone's pad, over the screen whose decision waits on it, or from Settings.
import type { ApprovalPinPort, ConfirmingOwner } from '@desktop/renderer/approval-pin.js';
import type { DecisionAbout } from '@bolusi/core';
import { decisionAboutText } from '@bolusi/device/models/approval-pin/about';
import type { ProofKind } from '@bolusi/device/models/approval-pin/model';
import type { SwitcherUser } from '@bolusi/device/models/switcher/model';
import type { ApprovalPinScreenProps } from '@mobile/src/screens/pin/ApprovalPinScreen.js';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

export function useApprovalPrompt({
  person,
  port,
  proofKinds,
  owners,
  offline,
}: {
  readonly person: SwitcherUser | null;
  readonly port: ApprovalPinPort;
  readonly proofKinds: readonly ProofKind[];
  readonly owners: readonly ConfirmingOwner[];
  readonly offline: boolean;
}): {
  readonly ask: (about: DecisionAbout | null) => Promise<boolean>;
  readonly openSetup: () => void;
  readonly surface: ApprovalPinScreenProps | null;
} {
  const [open, setOpen] = useState<{ mode: 'ask' | 'setup'; about: string | null } | null>(null);
  const waiting = useRef<{ promise: Promise<boolean>; done: (opened: boolean) => void } | null>(
    null,
  );
  const finish = useCallback((opened: boolean) => {
    const asked = waiting.current;
    waiting.current = null;
    setOpen(null);
    asked?.done(opened);
  }, []);
  // Whoever it was for left (a lock): nothing is approved in their name.
  const personId = person?.id ?? null;
  useEffect(() => () => finish(false), [personId, finish]);
  const ask = useCallback((about: DecisionAbout | null): Promise<boolean> => {
    // A second decision while one is asked shares its answer.
    if (waiting.current !== null) return waiting.current.promise;
    let done: (opened: boolean) => void = () => undefined;
    const promise = new Promise<boolean>((resolve) => (done = resolve));
    waiting.current = { promise, done };
    setOpen({ mode: 'ask', about: decisionAboutText(about) });
    return promise;
  }, []);
  const openSetup = useCallback(() => setOpen({ mode: 'setup', about: null }), []);
  const phonePort = useMemo(
    (): ApprovalPinScreenProps['port'] => ({
      ...port,
      isSet: async () => ({ set: await port.isSet(), ownPhone: false }),
    }),
    [port],
  );
  return {
    ask,
    openSetup,
    surface:
      open === null || person === null
        ? null
        : {
            ...open,
            offline,
            person: { id: person.id, name: person.name, roleKeys: person.roleKeys },
            port: phonePort,
            proofKinds,
            owners,
            onDone: finish,
          },
  };
}
