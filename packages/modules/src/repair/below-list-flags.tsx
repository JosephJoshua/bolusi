// What the server flags on a servisan for an owner (server sync/repair-conflicts.ts): "Harga di bawah
// daftar", a first price below the price list's; "Harga tanpa jenis perbaikan", a priced servisan
// finished with no repair type, which the list never judged; "Kelengkapan dihapus", an accessory
// taken off intake's list; "Biaya pembatalan lebih rendah", a cancel charging less than the
// servisan should have cost while its record does not show it. The owner looks at each and marks it
// checked; and a servisan two devices changed without knowing of each other. Shared by Perlu dicek on the phone and the PC.
import { sameDamage, shopDamage, type ShopDamage } from './shop-damage.js';
import {
  PLATFORM_PERMISSION,
  mayCheckConflict,
  type ConflictRow,
  type ModulePort,
  type platformModule,
} from '@bolusi/core';

import { INVENTORY_PERMISSION } from '../inventory/constants.js';
import { removedAccessories } from './applier.js';

import { claimReasonOf, type ClaimReason } from './claim-reason.js';
import { APPROVALS_VIEW_MAX, DAY_MS, finishedRepair, workPhotos } from './flows.js';
import { isInstallJob } from './intake-options.js';
import { optionLabel, repairTypeLabel } from './labels.js';
import { listFloor, listedLines } from './listed-quote.js';
import {
  INTAKE_PHOTO_SLOTS,
  REPAIR_CONFLICT_KEY,
  REPAIR_OP,
  REPAIR_PERMISSION,
} from './constants.js';
import {
  cancelBase,
  NO_CANCEL_FEES,
  standardCancelFee,
  type TicketDetailRow,
  type TicketEventRow,
  type TicketPhotoRow,
  type TicketSummaryRow,
} from './queries.js';
import type { RepairRuntime } from './runtime.js';

export interface BelowListTicket {
  readonly conflictId: string;
  readonly ticket: TicketSummaryRow;
  /** Its repairs, as the counter picked them. */
  readonly repairs: string;
  /** What the list asks for them now; null when it no longer prices them. */
  readonly listed: number | null;
  /** "Beli + pasang sparepart": what is low is its sparepart, against the Jual price. */
  readonly install: boolean;
}

/**
 * The servisan flagged under `conflictKey` still to be checked, newest first, each with its flag, but
 * for one about this person's own change, which someone else checks. Null for someone who cannot
 * check them: their Perlu dicek leaves it out. `ticketsOf` names the servisan of flags put on
 * something else.
 */
export async function flaggedTickets(
  rt: RepairRuntime,
  conflicts: ModulePort<typeof platformModule> | undefined,
  conflictKey: string,
  ticketsOf: (ids: readonly string[]) => Promise<ReadonlyMap<string, string>> = async (ids) =>
    new Map(ids.map((id) => [id, id])),
): Promise<
  readonly { readonly conflict: ConflictRow; readonly ticket: TicketSummaryRow }[] | null
> {
  if (
    conflicts === undefined ||
    !conflicts.hasPermission(PLATFORM_PERMISSION.conflictAcknowledge) ||
    !rt.hasPermission(REPAIR_PERMISSION.read)
  ) {
    return null;
  }
  const flagged = (
    await conflicts.query('listConflicts', {
      conflictKey,
      status: 'surfaced',
      limit: APPROVALS_VIEW_MAX,
    })
  ).rows.filter((row) => mayCheckConflict(row, conflicts));
  if (flagged.length === 0) return [];
  const ticketIds = await ticketsOf(flagged.map((row) => row.entityId));
  if (ticketIds.size === 0) return [];
  const page = await rt.query('listTickets', {
    filter: { ids: [...new Set(ticketIds.values())] },
    sort: 'createdAt.desc',
    limit: APPROVALS_VIEW_MAX,
  });
  const byId = new Map(page.rows.map((ticket) => [ticket.id, ticket]));
  return flagged.flatMap((conflict) => {
    const ticket = byId.get(ticketIds.get(conflict.entityId) ?? '');
    return ticket === undefined ? [] : [{ conflict, ticket }];
  });
}

/** The servisan whose price came in below the list's, with what the list asks for them now. */
export async function readBelowList(
  rt: RepairRuntime,
  conflicts: ModulePort<typeof platformModule> | undefined,
): Promise<readonly BelowListTicket[] | null> {
  const flagged = await flaggedTickets(rt, conflicts, REPAIR_CONFLICT_KEY.belowList);
  if (flagged === null) return null;
  // One row per servisan, as it stands now.
  const seen = new Set<string>();
  const rows = flagged.filter(({ ticket }) => !seen.has(ticket.id) && seen.add(ticket.id));
  return Promise.all(
    rows.map(async ({ conflict, ticket }): Promise<BelowListTicket> => {
      // What it was for and what the list asks, so the owner judges the price without opening it.
      const types =
        (await rt.query('getTicket', { ticketId: ticket.id })).rows[0]?.repairTypes ?? [];
      const prices = await rt.query('pricesForModels', {
        models: [{ brand: ticket.deviceBrand, model: ticket.deviceModel }],
      });
      const lines = listedLines(
        prices.rows,
        types.map((type) => ({
          repairType: type.item,
          grade: type.grade?.item ?? null,
          title: repairTypeLabel(type),
          graded: type.grade !== null,
        })),
      );
      return {
        conflictId: conflict.id,
        ticket,
        repairs: types.map((type) => repairTypeLabel(type)).join(', '),
        listed: lines.length === 0 ? null : listFloor(lines),
        install: isInstallJob(types),
      };
    }),
  );
}

/** A servisan changed on two devices, neither having heard of the other's change. */
export interface TwoDeviceChange {
  readonly conflictId: string;
  readonly ticket: TicketSummaryRow;
  /** The two changes, the earlier first; empty when this device cannot read them. */
  readonly changes: readonly TicketEventRow[];
  readonly at: number;
}

/** What two devices may change at once that needs an owner's look: its work, its place, its DP. */
export const TWO_DEVICE_KEYS = [
  REPAIR_CONFLICT_KEY.outcome,
  REPAIR_CONFLICT_KEY.location,
  REPAIR_CONFLICT_KEY.downPayment,
] as const;

/** Each pair of changes made on two devices at once, for an owner to see where it ended up. */
export async function readTwoDeviceChanges(
  rt: RepairRuntime,
  conflicts: ModulePort<typeof platformModule> | undefined,
): Promise<readonly TwoDeviceChange[] | null> {
  const read = await Promise.all(TWO_DEVICE_KEYS.map((key) => flaggedTickets(rt, conflicts, key)));
  if (read.some((rows) => rows === null)) return null;
  return Promise.all(
    read
      .flatMap((rows) => rows ?? [])
      .map(async ({ conflict, ticket }) => {
        const events = (await rt.query('getTicket', { ticketId: ticket.id })).rows[0]?.events ?? [];
        const changes = [conflict.opAId, conflict.opBId].flatMap(
          (id) => events.find((row) => row.id === id) ?? [],
        );
        return {
          conflictId: conflict.id,
          ticket,
          changes,
          at: changes.at(-1)?.at ?? conflict.detectedAt,
        };
      }),
  );
}

/** Another store's phone, taken in here offline after that store recorded it back or lost. */
export interface TakenBackStoreJob {
  readonly conflictId: string;
  /** The servisan opened here; its customer is the store that sent the phone. */
  readonly ticket: TicketSummaryRow;
  /** When that store recorded the phone back or lost. */
  readonly closedAt: number | null;
}

/** The take-ins that stood though the sending store had closed them, for an owner to check. */
export async function readTakenBackStoreJobs(
  rt: RepairRuntime,
  conflicts: ModulePort<typeof platformModule> | undefined,
): Promise<readonly TakenBackStoreJob[] | null> {
  const closed = new Map<string, number | null>();
  const flagged = await flaggedTickets(
    rt,
    conflicts,
    REPAIR_CONFLICT_KEY.storeJobTakenBack,
    async (ids) => {
      const jobs = (await rt.query('takenStoreJobs', { ids: [...ids] })).rows;
      for (const job of jobs) closed.set(job.ticketId, job.closedAt);
      return new Map(jobs.map((job) => [job.id, job.ticketId]));
    },
  );
  return (
    flagged?.map(({ conflict, ticket }) => ({
      conflictId: conflict.id,
      ticket,
      closedAt: closed.get(ticket.id) ?? null,
    })) ?? null
  );
}

/** A priced servisan finished with no repair type: who finished it and when. */
export interface NoRepairTypeTicket {
  readonly conflictId: string;
  readonly ticket: TicketSummaryRow;
  /** Who marked it repaired, by name; null when this device does not know them. */
  readonly finishedBy: string | null;
  readonly finishedAt: number;
}

/** The servisan finished with a price and no repair type, for an owner to check the price. */
export async function readNoRepairType(
  rt: RepairRuntime,
  conflicts: ModulePort<typeof platformModule> | undefined,
): Promise<readonly NoRepairTypeTicket[] | null> {
  const flagged = await flaggedTickets(rt, conflicts, REPAIR_CONFLICT_KEY.noRepairType);
  if (flagged === null) return null;
  return Promise.all(
    flagged.map(async ({ conflict, ticket }) => {
      const events = (await rt.query('getTicket', { ticketId: ticket.id })).rows[0]?.events ?? [];
      const event = events.find((row) => row.id === conflict.opAId);
      return {
        conflictId: conflict.id,
        ticket,
        finishedBy: event?.actorName ?? null,
        finishedAt: event?.at ?? conflict.detectedAt,
      };
    }),
  );
}

/** A handover whose photo the server's look found unlike the intake photo. */
export interface HandoverPhotoFlag {
  readonly conflictId: string;
  readonly ticket: TicketSummaryRow;
  /** What the look saw: another phone than the one left, or damage intake did not show. */
  readonly saw: 'otherPhone' | 'newDamage';
  /** The intake photo (the front, else the first there is) and the handover's; null when gone. */
  readonly before: TicketPhotoRow | null;
  readonly after: TicketPhotoRow | null;
  /** Who handed the phone back, by name; null when this device does not know them. */
  readonly by: string | null;
  readonly at: number;
}

/** The handovers whose photo shows another phone or new damage, for an owner to look at. */
export async function readHandoverPhotoFlags(
  rt: RepairRuntime,
  conflicts: ModulePort<typeof platformModule> | undefined,
): Promise<readonly HandoverPhotoFlag[] | null> {
  const kinds = [
    ['otherPhone', REPAIR_CONFLICT_KEY.handoverOtherPhone],
    ['newDamage', REPAIR_CONFLICT_KEY.handoverNewDamage],
  ] as const;
  const flagged = await Promise.all(
    kinds.map(async ([saw, key]) => ({ saw, rows: await flaggedTickets(rt, conflicts, key) })),
  );
  if (flagged.some((kind) => kind.rows === null)) return null;
  return Promise.all(
    flagged.flatMap(({ saw, rows }) =>
      (rows ?? []).map(async ({ conflict, ticket }) => {
        const detail = (await rt.query('getTicket', { ticketId: ticket.id })).rows[0];
        const event = detail?.events.find((row) => row.id === conflict.opAId);
        const photos = detail?.photos ?? [];
        const intake = INTAKE_PHOTO_SLOTS.map((slot) =>
          photos.find((photo) => photo.slot === slot),
        ).find((photo) => photo !== undefined);
        return {
          conflictId: conflict.id,
          ticket,
          saw,
          before: intake ?? null,
          after: photos.find((photo) => photo.slot === 'handover') ?? null,
          by: event?.actorName ?? null,
          at: event?.at ?? conflict.detectedAt,
        };
      }),
    ),
  );
}

/** Accessories taken off a servisan's intake list: what, who, when and why. */
export interface AccessoryRemoval {
  readonly conflictId: string;
  readonly ticket: TicketSummaryRow;
  /** The accessories removed, by the names intake showed: "Charger, Kotak". */
  readonly removed: string;
  readonly by: string | null;
  readonly at: number;
  /** The reason given with the correction; null when none was. */
  readonly reason: string | null;
}

/** Each correction that took an accessory off a servisan's list, for an owner to check. */
export async function readAccessoryRemovals(
  rt: RepairRuntime,
  conflicts: ModulePort<typeof platformModule> | undefined,
): Promise<readonly AccessoryRemoval[] | null> {
  const flagged = await flaggedTickets(rt, conflicts, REPAIR_CONFLICT_KEY.accessoryRemoved);
  if (flagged === null) return null;
  return Promise.all(
    flagged.map(async ({ conflict, ticket }) => {
      const events = (await rt.query('getTicket', { ticketId: ticket.id })).rows[0]?.events ?? [];
      const event = events.find((row) => row.id === conflict.opAId);
      const reason = typeof event?.detail['reason'] === 'string' ? event.detail['reason'] : '';
      return {
        conflictId: conflict.id,
        ticket,
        removed: removedAccessories(event?.detail ?? null)
          .map((option) => optionLabel('accessories', { id: option.item, label: option.label }))
          .join(', '),
        by: event?.actorName ?? null,
        at: event?.at ?? conflict.detectedAt,
        reason: reason.trim() === '' ? null : reason,
      };
    }),
  );
}

/** A cancel charging less than its servisan should have cost, beside what it should have been. */
export interface CancelFeeLow {
  readonly conflictId: string;
  readonly ticket: TicketSummaryRow;
  /** What the cancel charges now. */
  readonly fee: number;
  /** What it is measured from: the price of a finished servisan, else the store's fee now. */
  readonly base: number;
  readonly finished: boolean;
  /** Why it was cancelled, as the canceller wrote it. */
  readonly reason: string | null;
  readonly by: string | null;
  readonly at: number;
}

/** Each cancel the server flagged as charging less than its record shows, for an owner to check. */
export async function readCancelFeesLow(
  rt: RepairRuntime,
  conflicts: ModulePort<typeof platformModule> | undefined,
): Promise<readonly CancelFeeLow[] | null> {
  const flagged = await flaggedTickets(rt, conflicts, REPAIR_CONFLICT_KEY.cancelFeeLow);
  if (flagged === null) return null;
  const fees = (await rt.query('cancelFees', {})).rows[0] ?? NO_CANCEL_FEES;
  return Promise.all(
    flagged.map(async ({ conflict, ticket }) => {
      const detail = (await rt.query('getTicket', { ticketId: ticket.id })).rows[0];
      const event = detail?.events.find((row) => row.id === conflict.opAId);
      // Beyond repair it costs the store's fee, finished once before or not.
      const finished =
        detail !== undefined && detail.unrepairableReason === null && finishedRepair(detail);
      const standard = detail === undefined ? 0 : standardCancelFee(detail, fees);
      return {
        conflictId: conflict.id,
        ticket,
        fee: ticket.cancelFee ?? 0,
        base: cancelBase({ standard, finished, quoteTotal: ticket.quoteTotal }),
        finished,
        reason: detail?.outcomeNote ?? null,
        by: event?.actorName ?? null,
        at: event?.at ?? conflict.detectedAt,
      };
    }),
  );
}

/** A phone the shop damaged while repairing it, for an owner to look at (`repair:shop_damage`). */
export interface ShopDamageFlag {
  readonly conflictId: string;
  readonly ticket: TicketSummaryRow;
  /** As it stands now; null once it was taken away again. */
  readonly damage: ShopDamage | null;
  /** What it said at its worst since the flag, when that is not what it says now. */
  readonly said: ShopDamage | null;
  /** Who changed it last, when someone did. */
  readonly changedBy: string | null;
  /** Who wrote it down first, and when. */
  readonly by: string | null;
  readonly at: number;
}

/**
 * What stands now, beside the costliest word written since the flag: a big breakage turned into a
 * small one before an owner looked still shows.
 */
function damageSince(
  events: TicketDetailRow['events'],
  flaggedBy: string,
): Pick<ShopDamageFlag, 'damage' | 'said' | 'changedBy'> {
  const said = events.filter(({ kind }) => kind === REPAIR_OP.shopDamageSet);
  const since = said.slice(
    Math.max(
      0,
      said.findIndex(({ id }) => id === flaggedBy),
    ),
  );
  const damage = shopDamage({ events });
  const worst = since
    .map((event) => shopDamage({ events: [event] }))
    .filter((one) => one !== null)
    .reduce<ShopDamage | null>(
      (most, one) => (most === null || (one.cost ?? -1) > (most.cost ?? -1) ? one : most),
      null,
    );
  return {
    damage,
    said: sameDamage(worst, damage) ? null : worst,
    changedBy: since.length > 1 ? since.at(-1)!.actorName : null,
  };
}

/** What the shop broke that no owner has checked yet. */
export async function readShopDamage(
  rt: RepairRuntime,
  conflicts: ModulePort<typeof platformModule> | undefined,
): Promise<readonly ShopDamageFlag[] | null> {
  const flagged = await flaggedTickets(rt, conflicts, REPAIR_CONFLICT_KEY.shopDamage);
  if (flagged === null) return null;
  return Promise.all(
    flagged.map(async ({ conflict, ticket }) => {
      const events = (await rt.query('getTicket', { ticketId: ticket.id })).rows[0]?.events ?? [];
      const event = events.find((row) => row.id === conflict.opAId);
      return {
        conflictId: conflict.id,
        ticket,
        ...damageSince(events, conflict.opAId),
        by: event?.actorName ?? null,
        at: event?.at ?? conflict.detectedAt,
      };
    }),
  );
}

/** Over how long a technician's servisan beyond repair are counted. */
const UNREPAIRABLE_COUNT_DAYS = 30;

/** A servisan its technician gave up on, for an owner to look at. */
export interface UnrepairableFlag {
  readonly conflictId: string;
  readonly ticket: TicketSummaryRow;
  /** The latest photo of why, taken with it. */
  readonly photo: TicketPhotoRow | null;
  readonly by: string | null;
  readonly at: number;
  /** How many this technician gave up on lately, this one among them. */
  readonly count: number;
}

/** Every servisan a technician said cannot be repaired and no owner has checked yet. */
export async function readUnrepairable(
  rt: RepairRuntime,
  conflicts: ModulePort<typeof platformModule> | undefined,
  now: number,
): Promise<readonly UnrepairableFlag[] | null> {
  const flagged = await flaggedTickets(rt, conflicts, REPAIR_CONFLICT_KEY.unrepairable);
  if (flagged === null || flagged.length === 0) return flagged === null ? null : [];
  const counts = new Map(
    (
      await rt.query('unrepairableCounts', { since: now - UNREPAIRABLE_COUNT_DAYS * DAY_MS })
    ).rows.map((row) => [row.technicianId, row.count]),
  );
  return Promise.all(
    flagged.map(async ({ conflict, ticket }) => {
      const detail = (await rt.query('getTicket', { ticketId: ticket.id })).rows[0];
      const event = detail?.events
        .filter((row) => row.kind === REPAIR_OP.unrepairableMarked)
        .at(-1);
      return {
        conflictId: conflict.id,
        ticket,
        photo: (detail === undefined ? undefined : workPhotos(detail, 'after').at(-1)) ?? null,
        by: event?.actorName ?? null,
        at: event?.at ?? conflict.detectedAt,
        count: event === undefined ? 0 : (counts.get(event.actorId) ?? 0),
      };
    }),
  );
}

/** A servisan a part was taken for after another device cancelled it (`repair:part_after_cancel`). */
export interface PartAfterCancel {
  readonly conflictId: string;
  readonly ticket: TicketSummaryRow;
  /** The parts still out on it, with how many: what goes back to the shelf. */
  readonly parts: readonly { readonly name: string; readonly out: number }[];
  /** What those parts cost the store; null for whoever may not read costs, or with no cost yet. */
  readonly cost: number | null;
  /** Who took the latest part and when; the cancel's time when the take can no longer be read. */
  readonly by: string | null;
  readonly at: number;
}

/** A claim finished as a failed part with nothing put into Rusak (`repair:claim_part_missing`). */
export interface ClaimPartMissing {
  readonly conflictId: string;
  readonly ticket: TicketSummaryRow;
  /** Why it came back, as it stands now; null once the finish was taken back. */
  readonly reason: ClaimReason | null;
  /** The part is in Rusak by now, so only the flag is left. */
  readonly inRusak: boolean;
  /** Who finished it and when. */
  readonly by: string | null;
  readonly at: number;
}

/**
 * The claims whose failed part was not in Rusak when they were finished.
 * Null too for someone who may not see the stock, whose page would fail to read it.
 */
export async function readClaimPartsMissing(
  rt: RepairRuntime,
  conflicts: ModulePort<typeof platformModule> | undefined,
): Promise<readonly ClaimPartMissing[] | null> {
  const { inventory } = rt;
  if (inventory?.hasPermission(INVENTORY_PERMISSION.read) !== true) return null;
  const flagged = await flaggedTickets(rt, conflicts, REPAIR_CONFLICT_KEY.claimPartMissing);
  if (flagged === null) return null;
  return Promise.all(
    flagged.map(async ({ conflict, ticket }) => {
      const events = (await rt.query('getTicket', { ticketId: ticket.id })).rows[0]?.events ?? [];
      const used = (
        await inventory.query('partsForUse', { useKind: 'repair_ticket', useId: ticket.id })
      ).rows[0];
      const event = events.find((row) => row.id === conflict.opAId);
      return {
        conflictId: conflict.id,
        ticket,
        reason: claimReasonOf(ticket.outcome, events),
        inRusak: (used?.movements ?? []).some(
          (movement) => movement.kind === 'put_back' && movement.place === 'rusak',
        ),
        by: event?.actorName ?? null,
        at: event?.at ?? conflict.detectedAt,
      };
    }),
  );
}

/**
 * The cancelled servisan parts were taken for afterwards, with the parts still out on each.
 * Null too for someone who may not see the stock, whose page would fail to read it.
 */
export async function readPartsAfterCancel(
  rt: RepairRuntime,
  conflicts: ModulePort<typeof platformModule> | undefined,
): Promise<readonly PartAfterCancel[] | null> {
  const { inventory } = rt;
  if (inventory?.hasPermission(INVENTORY_PERMISSION.read) !== true) return null;
  const flagged = await flaggedTickets(rt, conflicts, REPAIR_CONFLICT_KEY.partAfterCancel);
  if (flagged === null) return null;
  return Promise.all(
    flagged.map(async ({ conflict, ticket }) => {
      const used = (
        await inventory.query('partsForUse', { useKind: 'repair_ticket', useId: ticket.id })
      ).rows[0];
      const take = used?.movements.find((movement) => movement.qty < 0);
      const costs = inventory.hasPermission(INVENTORY_PERMISSION.readCost)
        ? (await inventory.query('useCost', { useKind: 'repair_ticket', useId: ticket.id })).rows
        : [];
      const known = costs.flatMap((part) => (part.cost === null ? [] : [part.cost]));
      return {
        conflictId: conflict.id,
        ticket,
        parts: (used?.parts ?? [])
          .filter((part) => part.out > 0)
          .map((part) => ({ name: part.name, out: part.out })),
        cost: known.length === 0 ? null : known.reduce((sum, cost) => sum + cost, 0),
        by: take?.userName ?? null,
        at: take?.at ?? ticket.cancelledAt ?? conflict.detectedAt,
      };
    }),
  );
}
