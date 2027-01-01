// "Catatan tertahan" in Perlu dicek (owner decision 2026-12-09): changes someone made
// before they were deactivated or moved to another store, which reached the server only afterwards. The server
// refused them and keeps them for the owner (server oplog/steps/departed.ts). Each person's changes
// from one device are taken in ("Terima") or turned down ("Tolak") together, online, so a payment
// and the servisan it belongs to are never split. Taken in, they are checked again by every rule
// and reach every device by sync. The phone and the PC lay this out; the state lives here.
import { PLATFORM_ENTITY } from '@bolusi/core';
import { formatMoney, formatNumber, translateOpType } from '@bolusi/i18n';
import type { HeldWorkDecided, HeldWorkGroup } from '@bolusi/schemas';
import { useCallback, useEffect, useRef, useState } from 'react';

import { CASH_MOVE_KINDS, movesOut, type CashMoveKind } from '../money/constants.js';
import { tm } from '../money/i18n.js';
import { onPulled } from '../screen-kit/pulled.js';
import { useTick } from '../screen-kit/tick.js';
import { attentionDateTime, attentionTime, daysBefore, type AttentionLine } from './attention.js';
import { REPAIR_TICKET_ENTITY } from './constants.js';
import { tn } from './i18n.js';

/** The server's held work and the owner's answer (device `StaffControls.heldWork`). */
export interface HeldWorkPort {
  readonly list: () => Promise<readonly HeldWorkGroup[]>;
  readonly decide: (
    group: Pick<HeldWorkGroup, 'deviceId' | 'userId' | 'storeId'>,
    decision: 'accept' | 'decline',
  ) => Promise<HeldWorkDecided>;
}

/** How often an open Perlu dicek asks the server for held work: no change on this device tells of it. */
const HELD_REREAD_MS = 60_000;

/** What a held change is about, by the module that wrote it. */
export type HeldKind = 'repair' | 'money' | 'stock' | 'attendance' | 'other';

const KIND_OF_MODULE: Readonly<Record<string, HeldKind>> = {
  repair: 'repair',
  money: 'money',
  pay: 'money',
  sales: 'money',
  inventory: 'stock',
  purchasing: 'stock',
};
const KIND_ORDER: readonly HeldKind[] = ['repair', 'money', 'stock', 'attendance', 'other'];
/** Pay records of when someone works, not of money: absen, its corrections, days off, hours. */
const ATTENDANCE_TYPE = /^pay\.(attendance|clock|leave|schedule|work_day)_/;

export function heldKindOf(type: string): HeldKind {
  if (ATTENDANCE_TYPE.test(type)) return 'attendance';
  return KIND_OF_MODULE[type.slice(0, type.indexOf('.'))] ?? 'other';
}

/**
 * "2 servisan · 1 kas": what the changes were about, servisan first. Each record counts once, however
 * many changes were made to it: three steps on one servisan are "1 servisan". A new customer or a
 * setting is not a servisan, and a Latihan mark says nothing beside the store's own work.
 */
export function heldSummary(group: HeldWorkGroup): string {
  const records = new Map<HeldKind, Set<string>>();
  const work = group.changes.filter((change) => change.entityType !== PLATFORM_ENTITY.practice);
  for (const change of work.length === 0 ? group.changes : work) {
    const by = heldKindOf(change.type);
    const kind = by === 'repair' && change.entityType !== REPAIR_TICKET_ENTITY ? 'other' : by;
    const seen = records.get(kind) ?? new Set<string>();
    seen.add(change.subject ?? change.entityId);
    records.set(kind, seen);
  }
  return KIND_ORDER.flatMap((kind) => {
    const count = records.get(kind)?.size;
    return count === undefined ? [] : [tn(`repair.attention.heldWork.kind.${kind}`, { count })];
  }).join(' · ');
}

/** A time said on its own ("Kemarin 21.48") as it reads after other words. */
function inSentence(text: string): string {
  return text.charAt(0).toLocaleLowerCase('id') + text.slice(1);
}

/** The group as a Perlu dicek row: who, how many, on which device, what about, when they left. */
export function heldLine(group: HeldWorkGroup, readAt: number): AttentionLine {
  return {
    what: group.userName,
    value: tn('repair.attention.heldWork.count', { count: group.changes.length }),
    on: group.deviceName ?? tn('repair.attention.heldWork.unnamedDevice'),
    note: heldSummary(group),
    meta: tn(
      group.rightsChanged === true
        ? 'repair.attention.heldWork.rightsChanged'
        : group.rolesChanged === true
          ? 'repair.attention.heldWork.rolesChanged'
          : 'repair.attention.heldWork.left',
      // Inside the sentence: "Keluar dari toko ini kemarin 21.48", not "Kemarin".
      { time: inSentence(attentionTime(group.leftAt, readAt)) },
    ),
    tone: 'text',
  };
}

/**
 * Where the group's changes came from, and before what: their leaving, their role change, or the
 * owner's edit of what their role may do.
 */
export function heldMade(group: HeldWorkGroup, readAt: number): string {
  return tn(
    group.rightsChanged === true
      ? 'repair.attention.heldWork.madeBeforeRights'
      : group.rolesChanged === true
        ? 'repair.attention.heldWork.madeBeforeRoles'
        : 'repair.attention.heldWork.made',
    { device: heldLine(group, readAt).on ?? '', name: group.userName },
  );
}

/** One held change as the owner reads it: what it was, the part and how many, its amount, when. */
export interface HeldChangeRow {
  readonly id: string;
  readonly what: string;
  /** "LCD Oppo A5s × 2", for a change that moved a part. */
  readonly part: string | null;
  /** "Rp 150.000", for a change that moved money; shown right-aligned. */
  readonly amount: string | null;
  readonly when: string;
}

/** The changes about one servisan (or one document), under its number; `null` for the rest. */
export interface HeldChangeSection {
  readonly subject: string | null;
  /** The servisan number, "Lainnya" for the rest beside servisan, none when the list is one block. */
  readonly heading: string | null;
  readonly rows: readonly HeldChangeRow[];
}

/** A cash move names its own kind ("Biaya toko", "Tambah kembalian"), never "Kas keluar/masuk". */
function cashMoveOf(change: HeldWorkGroup['changes'][number]): CashMoveKind | null {
  return change.type === 'money.cash_moved' &&
    (CASH_MOVE_KINDS as readonly string[]).includes(change.kind ?? '')
    ? (change.kind as CashMoveKind)
    : null;
}

/**
 * A group's changes as the owner judges them: by servisan, in the order each first appears, with
 * the changes about no servisan last. Times share one form across the list: "Hari ini" and
 * "Kemarin" only when every change is that recent, dates for all otherwise.
 */
export function heldSections(group: HeldWorkGroup, readAt: number): HeldChangeSection[] {
  const relative = group.changes.every((change) => daysBefore(change.at, readAt) <= 1);
  const bySubject = new Map<string | null, HeldChangeRow[]>();
  for (const change of group.changes) {
    const subject = change.subject ?? null;
    const rows = bySubject.get(subject) ?? [];
    const move = cashMoveOf(change);
    rows.push({
      id: change.id,
      what: move === null ? translateOpType(change.type) : tm(`money.moveKind.${move}`),
      part:
        change.part == null
          ? null
          : tn('repair.attention.heldWork.part', {
              name: change.part.name,
              qty: formatNumber(change.part.qty),
            }),
      amount:
        change.amount == null
          ? null
          : formatMoney(move !== null && movesOut(move) ? -change.amount : change.amount),
      when: relative ? attentionTime(change.at, readAt) : attentionDateTime(change.at, readAt),
    });
    bySubject.set(subject, rows);
  }
  const sections = [...bySubject].map(([subject, rows]) => ({ subject, rows }));
  const ordered = [
    ...sections.filter((section) => section.subject !== null),
    ...sections.filter((section) => section.subject === null),
  ];
  return ordered.map((section) => ({
    ...section,
    heading:
      section.subject ?? (ordered.length > 1 ? tn('repair.attention.heldWork.otherChanges') : null),
  }));
}

export interface HeldWork {
  readonly groups: readonly HeldWorkGroup[];
  readonly busy: boolean;
  /** The last answer could not reach the server. */
  readonly failed: boolean;
  /** Changes a rule still refused when taken in, from the last answer. */
  readonly stillRefused: number;
  /** `say` tells what came of it, on the screen that asked. */
  readonly decide: (
    group: HeldWorkGroup,
    decision: 'accept' | 'decline',
    say: (words: string) => void,
  ) => Promise<void>;
  readonly clear: () => void;
}

/**
 * The held work waiting for this owner, read from the server when Perlu dicek opens and every minute
 * while its screen stays open; without a connection or a port, nothing shows. An answer that failed is in `failed` and `stillRefused`.
 */
export function useHeldWork(port: HeldWorkPort | undefined): HeldWork {
  // The port is rebuilt with its controls; the latest one is read at each call.
  const portRef = useRef(port);
  portRef.current = port;
  const present = port !== undefined;
  const [groups, setGroups] = useState<readonly HeldWorkGroup[]>([]);
  const [nonce, setNonce] = useState(0);
  const tick = useTick(HELD_REREAD_MS);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [stillRefused, setStillRefused] = useState(0);
  useEffect(() => onPulled(() => setNonce((n) => n + 1)), []);

  useEffect(() => {
    const current = portRef.current;
    if (current === undefined) {
      // The right to decide was taken away while signed in: nothing waits for them any more.
      setGroups([]);
      return;
    }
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
  }, [present, nonce, tick]);

  const decide = useCallback(
    async (group: HeldWorkGroup, decision: 'accept' | 'decline', say: (words: string) => void) => {
      const current = portRef.current;
      if (current === undefined) return;
      setBusy(true);
      setFailed(false);
      setStillRefused(0);
      try {
        const answer = await current.decide(group, decision);
        setStillRefused(answer.refused.length);
        say(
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
    [],
  );
  const clear = useCallback(() => {
    setFailed(false);
    setStillRefused(0);
  }, []);
  return { groups, busy, failed, stillRefused, decide, clear };
}
