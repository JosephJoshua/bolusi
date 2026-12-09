// "Catatan dari staf nonaktif" in Perlu dicek (owner decision 2026-12-09): changes someone made
// before they were deactivated or moved away, which reached the server only afterwards. The server
// refused them and keeps them for the owner (server oplog/steps/departed.ts). Each person's changes
// from one device are taken in ("Terima") or turned down ("Tolak") together, online, so a payment
// and the servisan it belongs to are never split. Taken in, they are checked again by every rule
// and reach every device by sync. The phone and the PC lay this out; the state lives here.
import { translateOpType } from '@bolusi/i18n';
import type { HeldWorkDecided, HeldWorkGroup } from '@bolusi/schemas';
import { useCallback, useEffect, useRef, useState } from 'react';

import { useDoneNote } from '../screen-kit/toast.js';
import { attentionTime, type AttentionLine } from './attention.js';
import { tn } from './i18n.js';

/** The server's held work and the owner's answer (device `StaffControls.heldWork`). */
export interface HeldWorkPort {
  readonly list: () => Promise<readonly HeldWorkGroup[]>;
  readonly decide: (
    group: Pick<HeldWorkGroup, 'deviceId' | 'userId' | 'storeId'>,
    decision: 'accept' | 'decline',
  ) => Promise<HeldWorkDecided>;
}

/** What a held change is about, by the module that wrote it. */
export type HeldKind = 'repair' | 'money' | 'stock' | 'other';

const KIND_OF_MODULE: Readonly<Record<string, HeldKind>> = {
  repair: 'repair',
  money: 'money',
  pay: 'money',
  sales: 'money',
  inventory: 'stock',
  purchasing: 'stock',
};
const KIND_ORDER: readonly HeldKind[] = ['repair', 'money', 'stock', 'other'];

export function heldKindOf(type: string): HeldKind {
  return KIND_OF_MODULE[type.slice(0, type.indexOf('.'))] ?? 'other';
}

/** "2 servisan · 1 uang": what the changes were about, servisan first. */
export function heldSummary(group: HeldWorkGroup): string {
  const counts = new Map<HeldKind, number>();
  for (const change of group.changes) {
    const kind = heldKindOf(change.type);
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  return KIND_ORDER.flatMap((kind) => {
    const count = counts.get(kind);
    return count === undefined ? [] : [tn(`repair.attention.heldWork.kind.${kind}`, { count })];
  }).join(' · ');
}

/** The group as a Perlu dicek row: who, how many, on which device, what about, when they left. */
export function heldLine(group: HeldWorkGroup, readAt: number): AttentionLine {
  return {
    what: group.userName,
    value: tn('repair.attention.heldWork.count', { count: group.changes.length }),
    on: group.deviceName ?? tn('repair.attention.heldWork.unnamedDevice'),
    note: heldSummary(group),
    meta: tn('repair.attention.heldWork.left', { time: attentionTime(group.leftAt, readAt) }),
    tone: 'text',
  };
}

/** One held change as the owner reads it: what it was, and when it was made. */
export function heldChangeText(
  change: HeldWorkGroup['changes'][number],
  readAt: number,
): { readonly what: string; readonly when: string } {
  return { what: translateOpType(change.type), when: attentionTime(change.at, readAt) };
}

export interface HeldWork {
  readonly groups: readonly HeldWorkGroup[];
  readonly busy: boolean;
  /** The last answer could not reach the server. */
  readonly failed: boolean;
  /** Changes a rule still refused when taken in, from the last answer. */
  readonly stillRefused: number;
  readonly decide: (group: HeldWorkGroup, decision: 'accept' | 'decline') => Promise<void>;
  readonly clear: () => void;
}

/**
 * The held work waiting for this owner, read from the server when Perlu dicek opens; without a
 * connection or a port, nothing shows. Answering says so with a toast, or why it could not.
 */
export function useHeldWork(port: HeldWorkPort | undefined): HeldWork {
  // The port is rebuilt with its controls; the latest one is read at each call.
  const portRef = useRef(port);
  portRef.current = port;
  const present = port !== undefined;
  const [groups, setGroups] = useState<readonly HeldWorkGroup[]>([]);
  const [nonce, setNonce] = useState(0);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [stillRefused, setStillRefused] = useState(0);
  const done = useDoneNote();

  useEffect(() => {
    const current = portRef.current;
    if (current === undefined) return;
    let live = true;
    void current.list().then(
      (next) => {
        if (live) setGroups(next);
      },
      () => {
        if (live) setGroups([]);
      },
    );
    return () => {
      live = false;
    };
  }, [present, nonce]);

  const decide = useCallback(
    async (group: HeldWorkGroup, decision: 'accept' | 'decline') => {
      const current = portRef.current;
      if (current === undefined) return;
      setBusy(true);
      setFailed(false);
      setStillRefused(0);
      try {
        const answer = await current.decide(group, decision);
        setStillRefused(answer.refused.length);
        done.say(
          tn(
            decision === 'accept' && answer.accepted > 0
              ? 'repair.attention.heldWork.accepted'
              : decision === 'accept'
                ? 'repair.attention.heldWork.noneAccepted'
                : 'repair.attention.heldWork.declined',
            { name: group.userName },
          ),
        );
      } catch {
        setFailed(true);
      } finally {
        setBusy(false);
        setNonce((n) => n + 1);
      }
    },
    [done],
  );
  const clear = useCallback(() => {
    setFailed(false);
    setStillRefused(0);
  }, []);
  return { groups, busy, failed, stillRefused, decide, clear };
}
