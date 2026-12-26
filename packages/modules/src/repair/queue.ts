// The technician queue (product-scope.md, "Bookings and the technician queue"): which repairs each
// technician takes, who the counter is shown first when it gives work out, and which servisan a
// technician's "Ambil servisan berikutnya" takes. Platform-free, so the phone, the PC and tests share it.
//
// The counter is only shown a suggestion; nothing is given out by itself (Joseph 2026-12-16).

/** Which repair types one technician takes, by their ids on the owner's list. */
export interface TechnicianSkills {
  readonly userId: string;
  readonly repairTypes: readonly string[];
}

/**
 * Whether a technician takes a servisan's repairs: every one of its types is theirs. Someone the
 * store never narrowed takes everything, and a servisan with no type (a warranty claim, an older
 * one) goes to anyone.
 */
export function takesRepairs(
  skills: readonly TechnicianSkills[],
  userId: string,
  repairTypes: readonly string[],
): boolean {
  const own = skills.find((row) => row.userId === userId);
  if (own === undefined) return true;
  return repairTypes.every((type) => own.repairTypes.includes(type));
}

/** A technician as the picker shows them, best first. */
export interface TechnicianChoice {
  readonly id: string;
  readonly name: string;
  /** Repairs they hold that are still in the store and being worked on. */
  readonly load: number;
  /** They take every repair this servisan needs. */
  readonly skilled: boolean;
  /** Clocked in today and not out again; null where the store does not use Absen. */
  readonly present: boolean | null;
  /** The one the counter is shown first, marked "Disarankan". */
  readonly suggested: boolean;
}

/**
 * Who should get a servisan: those who take its repairs, then those at work today, then the fewest
 * repairs in hand, then by name. The first is suggested only when they take its repairs and are not
 * known to be away; otherwise nobody is, and the counter chooses.
 */
export function rankTechnicians(input: {
  readonly technicians: readonly { readonly id: string; readonly name: string }[];
  readonly loads: ReadonlyMap<string, number>;
  readonly skills: readonly TechnicianSkills[];
  /** Who is clocked in today; null where the store does not use Absen. */
  readonly present: ReadonlySet<string> | null;
  readonly repairTypes: readonly string[];
}): TechnicianChoice[] {
  const { present } = input;
  const ranked = input.technicians
    .map((person) => ({
      id: person.id,
      name: person.name,
      load: input.loads.get(person.id) ?? 0,
      skilled: takesRepairs(input.skills, person.id, input.repairTypes),
      present: present === null ? null : present.has(person.id),
    }))
    .sort(
      (a, b) =>
        Number(b.skilled) - Number(a.skilled) ||
        Number(b.present ?? true) - Number(a.present ?? true) ||
        a.load - b.load ||
        a.name.localeCompare(b.name, 'id'),
    );
  return ranked.map((person, index) => ({
    ...person,
    suggested: index === 0 && person.skilled && person.present !== false,
  }));
}

/**
 * Who is at work now from a day's clocks, oldest first: their latest clock is a clock in. Null when
 * the store does not use Absen (nobody has clocked in there yet today and no start time is set), so
 * the picker does not call everyone away.
 */
export function presentFrom(
  clocks: readonly { readonly userId: string; readonly kind: 'in' | 'out' }[],
  usesAttendance: boolean,
): ReadonlySet<string> | null {
  if (!usesAttendance && clocks.length === 0) return null;
  const latest = new Map<string, 'in' | 'out'>();
  for (const clock of clocks) latest.set(clock.userId, clock.kind);
  return new Set([...latest].filter(([, kind]) => kind === 'in').map(([userId]) => userId));
}

/**
 * The servisan "Ambil servisan berikutnya" takes: the first in queue order whose repairs this
 * technician takes. `queue` is the servisan nobody here holds. Null when there is none for them.
 */
export function nextForTechnician<T>(
  queue: readonly T[],
  repairTypesOf: (ticket: T) => readonly string[],
  userId: string,
  skills: readonly TechnicianSkills[],
): T | null {
  return queue.find((ticket) => takesRepairs(skills, userId, repairTypesOf(ticket))) ?? null;
}

/** One technician's work as the owner sees it in "Per teknisi". */
export interface TechnicianWork<T = unknown> {
  readonly id: string;
  readonly name: string;
  /** Repairs in hand, still in the store and not finished. */
  readonly open: number;
  /** Of those, past the store's late limit. */
  readonly late: number;
  /** When the oldest of them came in; null with none in hand. */
  readonly oldestSince: number | null;
  /** Of those, the customer waits in the store. */
  readonly waiting: number;
  /** The servisan in hand, in queue order. */
  readonly tickets: readonly T[];
}

/**
 * Each technician's open work, from the store's unfinished servisan, busiest first; everyone who
 * can do repairs is listed, those with nothing in hand last.
 */
export function technicianWork<
  T extends {
    readonly technicianId: string | null;
    readonly createdAt: number;
    readonly waiting: boolean;
  },
>(
  technicians: readonly { readonly id: string; readonly name: string }[],
  tickets: readonly T[],
  isLate: (ticket: T) => boolean,
): TechnicianWork<T>[] {
  return technicians
    .map((person) => {
      const own = tickets.filter((ticket) => ticket.technicianId === person.id);
      return {
        id: person.id,
        name: person.name,
        open: own.length,
        late: own.filter(isLate).length,
        waiting: own.filter((ticket) => ticket.waiting).length,
        oldestSince: own.length === 0 ? null : Math.min(...own.map((ticket) => ticket.createdAt)),
        tickets: own,
      };
    })
    .sort((a, b) => b.open - a.open || b.late - a.late || a.name.localeCompare(b.name, 'id'));
}

/** A list or count of nobody's servisan, told who repairs here now; any other query is unchanged. */
export async function withStaffHere<T>(
  input: T,
  technicians: () => Promise<readonly { readonly id: string }[]>,
): Promise<T> {
  const filter = (
    input as
      | { readonly filter?: { readonly unassigned?: boolean; readonly staffIds?: unknown } }
      | undefined
  )?.filter;
  if (filter?.unassigned !== true || filter.staffIds !== undefined) return input;
  const staffIds = (await technicians()).map((person) => person.id);
  return { ...input, filter: { ...filter, staffIds } };
}
