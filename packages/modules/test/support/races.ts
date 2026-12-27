// Every pair of steps two offline devices can take on one record, from every situation it can be in.
//
// A random walk tries some orders; this tries all of them, on the real commands, rules and appliers.
// It first finds every situation a list of steps can lead to. From each one, one device takes a step
// and another takes one without hearing of it. The server judges both, in either order of arrival and
// with either device's clock the later one. Whatever happens, every device ends up with the same
// rows, the clocks decide nothing, and what the caller says of a record holds.
//
// Everything runs in attempts that are taken back (`RepairHarness.attempt`), so one record serves
// every case. A problem names the steps that lead to it, so it can be written out as its own test.
import { sql, type Kysely } from 'kysely';

import {
  DomainError,
  findUnits,
  ledSpan,
  refusalKeyOf,
  registerModules,
  sameCommand,
  type AnyModuleDefinition,
} from '@bolusi/core';
import type { SignedOperation } from '@bolusi/schemas';

import { ALL_MODULES } from '../../src/index.js';
import { openRepairHarness, type RepairHarness } from './repair-harness.js';

type Ops = readonly SignedOperation[];

export interface RaceStep<R> {
  /** Two steps that set the same thing: the later clock's stands, by design. */
  readonly sets?: string;
  /** Judged by what stood when it was signed (`requireHeld`, a rate), so the clock may decide. */
  readonly dated?: true;
  /** Cash already handed over: the server takes it whatever its device had not heard of. */
  readonly stands?: true;
  /** Taken at the other store of a record two stores share (`Races.otherStoreId`). */
  readonly atOther?: true;
  /** Runs commands on `h`; a step the device refuses is not one from here. */
  run(h: RepairHarness, record: R): Promise<unknown>;
}

export interface Races<R, S> {
  readonly seed: number;
  /**
   * The second store of a record two stores share. Each store's devices then hold only what the
   * server sends them, and once everything is synced both stores must read the record alike.
   */
  readonly otherStoreId?: string;
  /** Makes the record, and all it needs, on one device. */
  start(h: RepairHarness): Promise<R>;
  readonly steps: Readonly<Record<string, RaceStep<R>>>;
  /** What the record comes to, as the screens read it. */
  standing(h: RepairHarness, record: R): Promise<S>;
  /** What both stores read of it: asked at each when `otherStoreId` is given. */
  sharedBy?(h: RepairHarness, record: R): Promise<unknown>;
  /** Situations of one name are gone on from once. */
  situation(standing: S): string;
  /**
   * What is wrong with a record, which `step` brought from `before` to `standing`. `flagged` are the
   * refusals its ops stand despite, which an owner sees.
   */
  wrongWith(standing: S, before: S, step: string, flagged: ReadonlySet<string>): readonly string[];
  /** The projection tables every device must fold alike. */
  readonly tables: readonly string[];
}

const { operations } = registerModules(ALL_MODULES as readonly AnyModuleDefinition<never>[]);
const SECOND = 1_000;
const MINUTE = 60 * SECOND;

const otherStoreOf = new Map(
  ALL_MODULES.flatMap((module) =>
    Object.entries((module as unknown as AnyModuleDefinition<never>).operations).map(
      ([type, declared]) => [type, declared.otherStore] as const,
    ),
  ),
);

/** A device at each store of the record; one store's records are only ever at `here`. */
interface Devices {
  readonly here: RepairHarness;
  readonly there: RepairHarness | null;
}

/** What the server sends a store: the business's records, its own, and those that name it. */
const reaching = (h: RepairHarness, ops: Ops): Ops =>
  ops.filter(
    (op) =>
      op.storeId === null ||
      op.storeId === h.storeId ||
      otherStoreOf.get(op.type)?.(op.payload) === h.storeId,
  );

/** Runs every race: how many situations there were, and each problem found. */
export async function runRaces<R, S>(
  races: Races<R, S>,
): Promise<{ situations: number; problems: string[] }> {
  const first = await openRepairHarness(races.seed);
  const { tenantId, storeId, cashierId, technicianId, technician2Id, zeroUserId } = first;
  const users = [cashierId, technicianId, technician2Id, zeroUserId];
  const shared = { tenantId, storeId, users: [...users, first.ownerId, first.storeOwnerId] };
  const second = await openRepairHarness(races.seed + 1, shared);
  const server = await openRepairHarness(races.seed + 2, shared);
  const other = await openRepairHarness(races.seed + 3, shared);
  const { otherStoreId } = races;
  const there = [];
  if (otherStoreId !== undefined) {
    const atOther = { ...shared, storeId: otherStoreId };
    for (const n of [4, 5]) there.push(await openRepairHarness(races.seed + n, atOther));
  }
  // When the server got each op, which its own log says (pay/rules.ts `heardLess`).
  await sql`ALTER TABLE operations ADD COLUMN received_at INTEGER AS (arrival_seq)`.execute(
    server.db,
  );
  try {
    return await raceOn(races, {
      first: { here: first, there: there[0] ?? null },
      second: { here: second, there: there[1] ?? null },
      server,
      other,
    });
  } finally {
    for (const h of [first, second, server, other, ...there]) await h.close();
  }
}

async function raceOn<R, S>(
  races: Races<R, S>,
  devices: Readonly<
    Record<'first' | 'second', Devices> & Record<'server' | 'other', RepairHarness>
  >,
): Promise<{ situations: number; problems: string[] }> {
  const { server, other } = devices;
  let arrivals = 0;
  /** When both devices last heard from the server: after all they hold, before what either pushes. */
  let heard = 0;
  const deliver = async (h: RepairHarness, ops: Ops): Promise<void> => {
    for (const op of ops) await h.deliverPulled(op, (arrivals += 1));
  };

  const rowsOf = async (h: RepairHarness): Promise<string> => {
    const out: string[][] = [];
    for (const table of races.tables) {
      const { rows } = await sql<
        Record<string, unknown>
      >`SELECT * FROM ${sql.table(table)}`.execute(h.db as unknown as Kysely<never>);
      out.push(rows.map((row) => JSON.stringify(row, Object.keys(row).sort())).sort());
    }
    return JSON.stringify(out);
  };

  /** The ops each step writes on its store's device, which holds `base`, `after` ms later. */
  const stepsFrom = async ({ here, there }: Devices, base: Ops, record: R, after: number) => {
    const made = new Map<string, Ops>();
    for (const h of [here, there]) {
      if (h !== null) await stepsOn(h, h === there, base, record, after, made);
    }
    return made;
  };

  const stepsOn = async (
    h: RepairHarness,
    atOther: boolean,
    base: Ops,
    record: R,
    after: number,
    made: Map<string, Ops>,
  ): Promise<void> => {
    const at = Math.max(...base.map((op) => op.timestamp)) + after;
    const held = new Set(base.map((op) => op.id));
    await h.attempt(async () => {
      await deliver(h, reaching(h, base));
      for (const [name, step] of Object.entries(races.steps)) {
        if ((step.atOther === true) !== atOther) continue;
        h.advance(at - h.now());
        await h.attempt(async () => {
          try {
            await step.run(h, record);
          } catch (error) {
            if (error instanceof DomainError) return;
            throw error;
          }
          const ops = (await h.ownOps()).filter((op) => !held.has(op.id));
          if (ops.length > 0) made.set(name, ops);
        });
      }
    });
  };

  /** What each store reads of the record once it holds all the server took. */
  const readByStores = async (all: Ops, record: R): Promise<string[]> => {
    const { here, there } = devices.first;
    const read: string[] = [];
    for (const h of [here, there]) {
      if (h === null || races.sharedBy === undefined) continue;
      await h.attempt(async () => {
        await deliver(h, reaching(h, all));
        read.push(JSON.stringify(await races.sharedBy!(h, record)));
      });
    }
    return read;
  };

  /**
   * Judges a device's push as the server does: each op alone by its rule, against what was taken
   * before it, and a unit whole or not at all, an approval's decision with it. `unheard` are the records another device changed.
   */
  const judge = async (pushed: Ops, unheard: ReadonlySet<string>) => {
    const taken: SignedOperation[] = [];
    const verdicts: string[] = [];
    const flagged = new Set<string>();
    const refusalOf = async (op: SignedOperation): Promise<string | null> => {
      try {
        await server.checkRule(op, undefined, {
          holdsPermission: async (userId, permission) => server.hasPermission(userId, permission),
          unheard: (ids) => Promise.resolve(new Set(ids.filter((id) => unheard.has(id)))),
          deviceSyncedAt: heard,
          stands: (refusal) => void flagged.add(refusal),
        });
        return null;
      } catch (error) {
        if (error instanceof DomainError) return refusalKeyOf(error) ?? error.code;
        throw error;
      }
    };
    const unitFor = (type: string) => operations.unitFor(type);
    for (let index = 0; index < pushed.length; index += 1) {
      // From here on: what a lead (an approval) took along is no part of a later unit.
      const [next] = findUnits(pushed.slice(index), unitFor, sameCommand);
      const unit =
        (await ledSpan(pushed, index, unitFor, server.db as never)) ??
        (next?.start === 0 ? { start: index, end: index + next.end } : undefined);
      const run = unit === undefined ? [pushed[index]!] : pushed.slice(unit.start, unit.end + 1);
      const refusal = await server.attempt(async () => {
        for (const op of run) {
          const why = await refusalOf(op);
          if (why !== null) return `${op.type} refused, ${why}`;
          await deliver(server, [op]);
        }
        return null;
      });
      index += run.length - 1;
      if (refusal !== null) {
        verdicts.push(refusal);
        continue;
      }
      await deliver(server, run);
      taken.push(...run);
      verdicts.push(...run.map((op) => op.type));
    }
    return { taken, verdicts, flagged };
  };

  // Taken back like everything else: each device is handed the ops it holds before its steps.
  const { record, made } = await devices.first.here.attempt(async () => ({
    record: await races.start(devices.first.here),
    made: await devices.first.here.ownOps(),
  }));
  const problems: string[] = [];
  const seen = new Set<string>();
  const found: { readonly path: readonly string[]; readonly ops: Ops }[] = [
    { path: [], ops: made },
  ];

  const raceFrom = async (path: readonly string[], base: Ops): Promise<void> => {
    // The first device's clock runs ten minutes behind all it has heard, the second's is right.
    const early = await stepsFrom(devices.first, base, record, -10 * MINUTE);
    const late = await stepsFrom(devices.second, base, record, 30 * SECOND);
    const steps = [...early.keys()].filter((name) => late.has(name));
    for (const one of steps) {
      const outcomes = new Map<string, { verdicts: string; ended: S }>();
      for (const [firstBy, secondBy] of [
        [early, late],
        [late, early],
      ] as const) {
        await server.attempt(async () => {
          const arrived = await judge(firstBy.get(one)!, new Set());
          const after = await races.standing(server, record);
          if (firstBy === early && !seen.has(races.situation(after))) {
            seen.add(races.situation(after));
            found.push({ path: [...path, one], ops: [...base, ...arrived.taken] });
          }
          const unheard = new Set(arrived.taken.map((op) => op.entityId));
          for (const two of steps) {
            await server.attempt(async () => {
              const followed = await judge(secondBy.get(two)!, unheard);
              const ended = await races.standing(server, record);
              const verdicts = [...arrived.verdicts, '|', ...followed.verdicts].join(' ');
              const signed = firstBy === early ? 'later' : 'earlier';
              const where = `${[...path, one].join(' > ')}, then unheard and signed ${signed} "${two}" (${verdicts})`;
              problems.push(
                ...races
                  .wrongWith(ended, after, two, followed.flagged)
                  .map((wrong) => `${where}: ${wrong}`),
              );

              if (
                races.steps[two]!.stands === true &&
                followed.taken.length < secondBy.get(two)!.length
              ) {
                problems.push(`${where}: what already happened was refused`);
              }

              // Another device gets the same ops the other way round.
              const same = await other.attempt(async () => {
                await deliver(other, [...followed.taken, ...arrived.taken]);
                return (await rowsOf(other)) === (await rowsOf(server));
              });
              if (!same) problems.push(`${where}: another device ends up elsewhere`);

              const all = [...base, ...arrived.taken, ...followed.taken];
              const read = await readByStores(all, record);
              if (new Set(read).size > 1) {
                problems.push(`${where}: the stores read ${read.join(' and ')}`);
              }

              const before = outcomes.get(two);
              if (before === undefined) {
                outcomes.set(two, { verdicts, ended });
                return;
              }
              const { sets } = races.steps[one]!;
              const lastStands = sets !== undefined && sets === races.steps[two]!.sets;
              if (races.steps[one]!.dated === true || races.steps[two]!.dated === true) return;
              if (
                before.verdicts !== verdicts ||
                (!lastStands && JSON.stringify(before.ended) !== JSON.stringify(ended))
              ) {
                problems.push(
                  `${where}: the clocks decide, ${JSON.stringify(before)} or ${JSON.stringify(ended)}`,
                );
              }
            });
          }
        });
      }
    }
  };

  // `found` grows while it is walked, until no step leads anywhere new.
  for (const { path, ops } of found) {
    await other.attempt(async () => {
      await deliver(other, ops);
      await server.attempt(async () => {
        await deliver(server, ops);
        heard = arrivals;
        await raceFrom(path, ops);
      });
    });
  }
  return { situations: found.length, problems };
}
