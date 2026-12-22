/**
 * "Latihan": the real screens over a made-up store that lives only in memory. It is built with no
 * database, key or connection, so nothing done in it can reach the store's stock, money, customers
 * or reports; and while it is open nothing leaves the app either (shared/outside.ts).
 */
import { OWNER_POWER_PERMISSIONS } from '@bolusi/core';

import { tm } from '../money/i18n.js';
import { PAY_PERMISSION } from '../pay/constants.js';
import { PURCHASING_PERMISSION } from '../purchasing/constants.js';
import { heldInPractice, holdOutside, type HeldOutside } from '../shared/outside.js';

import { useEffect, useRef, useState } from 'react';

import { DEMO_NAMES, DEMO_REPAIR_ROLES, demoRepairRuntime, type DemoRepairRole } from './demo.js';
import { opensAttention } from './flows.js';
import type { RepairKey } from './i18n.js';
import { PRACTICE_PHOTO, PRACTICE_RECEIPT, PRACTICE_SIGNATURE } from './practice-photo.js';
import type { RepairPrinting, RepairRuntime } from './runtime.js';
import type { SalesPort } from '../sales/runtime.js';
import type { PracticeStart } from './start.js';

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
 * Who a person is in the made-up store: whoever there may do at least what they do. What that one
 * may do besides is left out by their own permissions.
 */
function practiceRole({ tasks, hasPermission }: PracticeStart): DemoRepairRole {
  if (opensAttention({ hasPermission })) {
    return hasPermission(PURCHASING_PERMISSION.buy) ? 'owner' : 'manager';
  }
  if (tasks.length === 0) return 'owner';
  if (!tasks.includes('work')) return 'counter';
  return tasks.length === 1 ? 'technician' : 'manager';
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
  start: PracticeStart,
  now: number,
  as: DemoRepairRole = practiceRole(start),
): RepairRuntime {
  const { hasPermission } = start;
  const demo = demoRepairRuntime(as, {
    now,
    settled: true,
    offers: (permission) =>
      hasPermission(permission) &&
      // The person's own pay is about them, not about a job to learn.
      permission !== PAY_PERMISSION.own,
    practisingOwner: OWNER_POWER_PERMISSIONS.some(hasPermission),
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
  start: PracticeStart,
  clock: () => number,
  /** Told each command that went through and each message or print held back, which is how a lesson knows its job is done. */
  onDone?: CommandHeard,
  /** Who to be in the made-up store, for a lesson whose work waits with someone there. */
  as: DemoRepairRole = practiceRole(start),
): Practice {
  const tell = useRef(onDone);
  tell.current = onDone;
  // Built once: a practice keeps its store until it is left.
  const [runtime] = useState<RepairRuntime>(() => {
    const made = practiceRuntime(start, clock(), as);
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
    userId: DEMO_REPAIR_ROLES[as].userId,
    said: held === null ? 'repair.practice.safe' : HELD_KEY[held.what],
    held: held !== null,
  };
}
