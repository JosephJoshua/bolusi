/**
 * "Latihan": the real screens over a made-up store that lives only in memory. It is built with no
 * database, key or connection, so nothing done in it can reach the store's stock, money, customers
 * or reports; and while it is open nothing leaves the app either (shared/outside.ts).
 */
import { OWNER_POWER_PERMISSIONS } from '@bolusi/core';

import { MONEY_PERMISSION } from '../money/constants.js';
import { tm } from '../money/i18n.js';
import { PAY_PERMISSION } from '../pay/constants.js';
import { heldInPractice, holdOutside, type HeldOutside } from '../shared/outside.js';

import { useEffect, useRef, useState } from 'react';

import {
  DEMO_NAMES,
  DEMO_REPAIR_ROLES,
  demoRepairRuntime,
  type DemoRepairOptions,
  type DemoRepairRole,
} from './demo.js';
import { opensAttention } from './flows.js';
import type { RepairKey } from './i18n.js';
import { PRACTICE_PHOTO, PRACTICE_RECEIPT, PRACTICE_SIGNATURE } from './practice-photo.js';
import type { RepairPrinting, RepairRuntime } from './runtime.js';
export * from './practice-chat.js';
import type { SalesPort } from '../sales/runtime.js';
import type { PracticeWork } from './start.js';

/** How long the bar says what practice held back. */
const HELD_SAID_MS = 5_000;

export const PRACTICE_STORE_NAME = 'Toko Latihan';

/** What the practice bar says was held back. */
const HELD_KEY: Readonly<Record<HeldOutside, RepairKey>> = {
  message: 'repair.practice.notSent',
  print: 'repair.practice.notPrinted',
};

export interface Practice {
  readonly runtime: RepairRuntime;
  /** Who the made-up store knows this person as. */
  readonly userId: string;
  /** What was just held back, for the bar; else what practice is. */
  readonly said: RepairKey;
  /** `said` is news, not the standing line. */
  readonly held: boolean;
}

/** Everyone's name in the made-up store, by id; the person practising goes by their own. */
export function practiceNames(
  practisingAs: string,
  name: string,
): Readonly<Record<string, string>> {
  return { ...Object.fromEntries(DEMO_NAMES), [practisingAs]: name };
}

/**
 * Who a person is in the made-up store: whoever there does the work most like theirs. It says which
 * servisan, sales and requests there are theirs, never what they may do.
 */
function practiceRole({ tasks, hasPermission }: PracticeWork): DemoRepairRole {
  if (OWNER_POWER_PERMISSIONS.some(hasPermission)) return 'owner';
  // The payments to check there came in at the counter, and nobody checks their own.
  if (opensAttention({ hasPermission }) || hasPermission(MONEY_PERMISSION.checkPayments)) {
    return 'manager';
  }
  if (!tasks.includes('work')) return 'counter';
  return tasks.length === 1 ? 'technician' : 'manager';
}

/**
 * What they may do in the made-up store: what they may for real, of all it can do. A lesson keeps to
 * what whoever it is told of may do too, so its steps are the ones it tells.
 */
function practisedPermissions(
  { hasPermission, limitOf }: PracticeWork,
  lessonAs: DemoRepairRole | undefined,
): NonNullable<DemoRepairOptions['practising']> {
  const { permissions }: { readonly permissions: readonly string[] } =
    DEMO_REPAIR_ROLES[lessonAs ?? 'owner'];
  // The made-up store's own amounts: a real limit of Rp 0 would leave nothing to practise.
  const limits = Object.entries(DEMO_REPAIR_ROLES.manager.limits).filter(([permission]) =>
    lessonAs === undefined ? limitOf(permission) !== null : lessonAs === 'manager',
  );
  return {
    permissions: permissions.filter(
      (permission) =>
        hasPermission(permission) &&
        // The person's own pay is about them, not about a job to learn.
        permission !== PAY_PERMISSION.own,
    ),
    limits: Object.fromEntries(limits),
  };
}

/** Printing that says it did, with no paper used and no printer needed. */
function heldPrinting(printing: RepairPrinting): RepairPrinting {
  const hold = (): Promise<'done'> => {
    heldInPractice('print');
    return Promise.resolve('done');
  };
  return {
    storeName: () => Promise.resolve(PRACTICE_STORE_NAME),
    readPaper: printing.readPaper,
    writePaper: printing.writePaper,
    imageDataUri: () => Promise.resolve(null),
    output: hold,
    receipt: { width: () => Promise.resolve(58), print: hold },
  };
}

/** Sales with no cart to rescue: a warning about one is not theirs to solve. */
function withoutLostCarts(sales: SalesPort): SalesPort {
  const query: SalesPort['query'] = (name, input) =>
    name === 'lostCarts'
      ? sales.query(name, { ...input, paidBefore: 0 })
      : sales.query(name, input);
  return { ...sales, query };
}

/** The made-up store with the places and jobs this person has in the real one, fresh each time. */
export function practiceRuntime(
  start: PracticeWork,
  now: number,
  /** Who a lesson is told of; left out to try things freely. */
  lessonAs?: DemoRepairRole,
): RepairRuntime {
  const demo = demoRepairRuntime(lessonAs ?? practiceRole(start), {
    now,
    settled: true,
    practising: practisedPermissions(start, lessonAs),
  });
  /** The pictures that are not of a phone. */
  const pictures = new Map<string, string>();
  return {
    ...demo,
    capturePhoto: async (options) => {
      const taken = await demo.capturePhoto(options);
      if (taken !== null && options?.title === tm('money.move.receipt')) {
        pictures.set(taken.mediaRef.mediaId, PRACTICE_RECEIPT);
      }
      return taken;
    },
    captureSignature: async (options) => {
      const signed = await demo.captureSignature(options);
      if (signed !== null) pictures.set(signed.mediaRef.mediaId, PRACTICE_SIGNATURE);
      return signed;
    },
    sales: demo.sales === undefined ? undefined : withoutLostCarts(demo.sales),
    // Photos and signatures are taken for them: no camera, no file, no paired phone.
    loadThumbnail: ({ mediaId }) =>
      Promise.resolve({
        kind: 'ready',
        uri: pictures.get(mediaId) ?? PRACTICE_PHOTO,
      }),
    // No customer page exists for a made-up servisan, so nothing links to one.
    statusSite: null,
    printing: demo.printing === undefined ? undefined : heldPrinting(demo.printing),
    sharePhoto: () => {
      heldInPractice('message');
      return Promise.resolve('done');
    },
    saveFile: undefined,
  };
}

type CommandHeard = (command: string, input: Readonly<Record<string, unknown>>) => void;

/** A module's port that tells of each of its commands that went through. */
function heard<P extends { readonly run: (...args: never[]) => Promise<unknown> }>(
  port: P,
  hear: CommandHeard,
): P {
  const run = async (...args: never[]): Promise<unknown> => {
    const result = await port.run(...args);
    const [command, input] = args as readonly unknown[];
    hear(command as string, input as Readonly<Record<string, unknown>>);
    return result;
  };
  return { ...port, run };
}

/** One practice, from opening it to leaving it. */
export function usePractice(
  start: PracticeWork,
  clock: () => number,
  /** Told each command that went through and each message or print held back, which is how a lesson knows its job is done. */
  onDone?: CommandHeard,
  /** Who to be in the made-up store, for a lesson whose work waits with someone there. */
  lessonAs?: DemoRepairRole,
): Practice {
  const tell = useRef(onDone);
  tell.current = onDone;
  // Built once: a practice keeps its store until it is left.
  const [runtime] = useState<RepairRuntime>(() => {
    const made = practiceRuntime(start, clock(), lessonAs);
    const hear: CommandHeard = (command, input) => tell.current?.(command, input);
    return {
      ...heard(made, hear),
      money: heard(made.money, hear),
      pay: made.pay === undefined ? undefined : heard(made.pay, hear),
      approvals: heard(made.approvals, hear),
      sales: made.sales === undefined ? undefined : heard(made.sales, hear),
      inventory: made.inventory === undefined ? undefined : heard(made.inventory, hear),
      purchasing: made.purchasing === undefined ? undefined : heard(made.purchasing, hear),
    };
  });
  const [held, setHeld] = useState<{ readonly what: HeldOutside } | null>(null);
  useEffect(
    () =>
      holdOutside((what) => {
        setHeld({ what });
        tell.current?.(what, {});
      }),
    [],
  );
  useEffect(() => {
    if (held === null) return undefined;
    const timer = setTimeout(() => setHeld(null), HELD_SAID_MS);
    return () => clearTimeout(timer);
  }, [held]);
  return {
    runtime,
    userId: runtime.userId,
    said: held === null ? 'repair.practice.safe' : HELD_KEY[held.what],
    held: held !== null,
  };
}
