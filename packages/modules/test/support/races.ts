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
  /** Runs commands on `h`; a step the device refuses is not one from here. */
  run(h: RepairHarness, record: R): Promise<unknown>;
}

export interface Races<R, S> {
  readonly seed: number;
  /** Makes the record, and all it needs, on one device. */
  start(h: RepairHarness): Promise<R>;
  readonly steps: Readonly<Record<string, RaceStep<R>>>;
  /** What the record comes to, as the screens read it. */
  standing(h: RepairHarness, record: R): Promise<S>;
  /** Situations of one name are gone on from once. */
  situation(standing: S): string;
  /** What is wrong with a record, which `step` brought from `before` to `standing`. */
  wrongWith(standing: S, before: S, step: string): readonly string[];
  /** The projection tables every device must fold alike. */
  readonly tables: readonly string[];
}

const { operations } = registerModules(ALL_MODULES as readonly AnyModuleDefinition<never>[]);
const SECOND = 1_000;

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
  try {
    return await raceOn(races, { first, second, server, other });
  } finally {
    for (const h of [first, second, server, other]) await h.close();
  }
}

async function raceOn<R, S>(
  races: Races<R, S>,
  devices: Readonly<Record<'first' | 'second' | 'server' | 'other', RepairHarness>>,
): Promise<{ situations: number; problems: string[] }> {
  const { server, other } = devices;
  let arrivals = 0;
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

  /** The ops each step writes on `h`, which holds `base`, `after` ms later. */
  const stepsFrom = async (h: RepairHarness, base: Ops, record: R, after: number) => {
    const at = Math.max(...base.map((op) => op.timestamp)) + after;
    const held = new Set(base.map((op) => op.id));
    const made = new Map<string, Ops>();
    await h.attempt(async () => {
      await deliver(h, base);
      for (const [name, step] of Object.entries(races.steps)) {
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
    return made;
  };

  /**
   * Judges a device's push as the server does: each op alone by its rule, against what was taken
   * before it, and a unit whole or not at all. `unheard` are the records another device changed.
   */
  const judge = async (pushed: Ops, unheard: ReadonlySet<string>) => {
    const taken: SignedOperation[] = [];
    const verdicts: string[] = [];
    const refusalOf = async (op: SignedOperation): Promise<string | null> => {
      try {
        await server.checkRule(op, undefined, {
          holdsPermission: async (userId, permission) => server.hasPermission(userId, permission),
          unheard: (ids) => Promise.resolve(new Set(ids.filter((id) => unheard.has(id)))),
        });
        return null;
      } catch (error) {
        if (error instanceof DomainError) return refusalKeyOf(error) ?? error.code;
        throw error;
      }
    };
    const units = findUnits(pushed, (type) => operations.unitFor(type), sameCommand);
    for (let index = 0; index < pushed.length; index += 1) {
      const unit = units.find(({ start }) => start === index);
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
    return { taken, verdicts };
  };

  // Taken back like everything else: each device is handed the ops it holds before its steps.
  const { record, made } = await devices.first.attempt(async () => ({
    record: await races.start(devices.first),
    made: await devices.first.ownOps(),
  }));
  const problems: string[] = [];
  const seen = new Set<string>();
  const found: { readonly path: readonly string[]; readonly ops: Ops }[] = [
    { path: [], ops: made },
  ];

  const raceFrom = async (path: readonly string[], base: Ops): Promise<void> => {
    // The second device's clock runs half a minute ahead of the first's.
    const early = await stepsFrom(devices.first, base, record, SECOND);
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
                ...races.wrongWith(ended, after, two).map((wrong) => `${where}: ${wrong}`),
              );

              // Another device gets the same ops the other way round.
              const same = await other.attempt(async () => {
                await deliver(other, [...followed.taken, ...arrived.taken]);
                return (await rowsOf(other)) === (await rowsOf(server));
              });
              if (!same) problems.push(`${where}: another device ends up elsewhere`);

              const before = outcomes.get(two);
              if (before === undefined) {
                outcomes.set(two, { verdicts, ended });
                return;
              }
              const { sets } = races.steps[one]!;
              const lastStands = sets !== undefined && sets === races.steps[two]!.sets;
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
        await raceFrom(path, ops);
      });
    });
  }
  return { situations: found.length, problems };
}
