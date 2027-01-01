// The lists the counter picks from at intake, which the owner edits (product-scope.md, "Configurable
// intake lists"): condition checks, accessories left with the phone, intake photo angles, one-tap
// brands, ready-by choices, repair types ("Jenis servisan", each with its warranty) and what the
// counter checks with the customer at handover, and the part grades (Original, OEM, KW) a repair
// type can be done with, each with its own warranty. The owner keeps one list of each for the whole
// franchise; a store hides the items it does not use. A ticket records the label it showed, so a
// later rename or removal never rewrites an old servisan.
//
// Platform-free and pure, so the command, the intake screens and the owner's editor share every rule.
import { storeDayBounds } from '@bolusi/schemas';

import { INTAKE_PHOTO_SLOTS } from './constants.js';

export const INTAKE_OPTION_LISTS = [
  'checks',
  'accessories',
  'photoAngles',
  'brands',
  'readyBy',
  'repairTypes',
  'handoverChecks',
  'grades',
] as const;
export type IntakeOptionList = (typeof INTAKE_OPTION_LISTS)[number];

/**
 * One item on a list. `id` is stable across renames (a store's hiding and a half-done intake follow
 * it); `label` is what the owner typed, or null for a built-in item that still has its app name,
 * which then reads in either language. Ready-by items are always null: their name is their days.
 */
export interface IntakeOption {
  readonly id: string;
  readonly label: string | null;
  /** A repair type's warranty in days from pickup (0: none). Repair types only. */
  readonly warrantyDays?: number | undefined;
  /** A repair type the counter films the customer's ownership statement for. Repair types only. */
  readonly needsVideo?: boolean | undefined;
  /**
   * The part grades a repair type is done with, each with its warranty in days. Absent or empty:
   * the type asks for no grade (software, cleaning). Repair types only.
   */
  readonly grades?: GradeTerms[] | undefined;
}

/** One grade a repair type offers: a `grades` list item and the warranty a repair with it gets. */
export interface GradeTerms {
  readonly id: string;
  readonly warrantyDays: number;
}

export type IntakeOptionLists = Readonly<Record<IntakeOptionList, readonly IntakeOption[]>>;

/** The franchise lists plus what this store hides, as the `intakeOptionSettings` query reads them. */
export interface IntakeOptionSettings {
  readonly lists: IntakeOptionLists;
  readonly hidden: Readonly<Record<IntakeOptionList, readonly string[]>>;
}

/** Condition checks offered by default, in the order a counter person tests them. */
export const INTAKE_CHECKS = [
  'screen',
  'touch',
  'camera',
  'speaker',
  'microphone',
  'charging',
  'buttons',
  'signal',
  'biometrics',
] as const;
export type IntakeCheck = (typeof INTAKE_CHECKS)[number];

/** Things customers commonly leave with the phone. */
export const PERIPHERALS = ['charger', 'cable', 'case', 'simCard', 'memoryCard', 'box'] as const;
export type Peripheral = (typeof PERIPHERALS)[number];

/** Brands the stores see most, offered as one-tap answers; any other brand is typed. */
export const COMMON_BRANDS = [
  'Samsung',
  'Oppo',
  'Vivo',
  'Xiaomi',
  'Realme',
  'Infinix',
  'iPhone',
] as const;

/**
 * Repair types offered by default, with the usual warranty of a week (owner, 2027-01-01); water damage
 * and unlocking carry none. Unlocking is where a stolen phone turns up, so the customer says on video
 * that it is theirs.
 */
export const REPAIR_TYPES = [
  { id: 'screen', warrantyDays: 7, needsVideo: false },
  { id: 'battery', warrantyDays: 7, needsVideo: false },
  { id: 'chargingPort', warrantyDays: 7, needsVideo: false },
  { id: 'camera', warrantyDays: 7, needsVideo: false },
  { id: 'audio', warrantyDays: 7, needsVideo: false },
  { id: 'buttons', warrantyDays: 7, needsVideo: false },
  { id: 'noPower', warrantyDays: 7, needsVideo: false },
  { id: 'software', warrantyDays: 7, needsVideo: false },
  { id: 'waterDamage', warrantyDays: 0, needsVideo: false },
  { id: 'unlock', warrantyDays: 0, needsVideo: true },
] as const;
export type RepairTypeId = (typeof REPAIR_TYPES)[number]['id'];
export const MAX_WARRANTY_DAYS = 365;

/**
 * "Beli + pasang sparepart" (repair/install-job.ts), recognised by its id whatever it is renamed to.
 * Few stores sell it, so it is not on the list until the owner adds it.
 */
export const INSTALL_REPAIR_TYPE = 'partInstall';

/** Whether a servisan recorded with these repair types is an installation. */
export function isInstallJob(types: readonly Pick<RecordedRepairType, 'item'>[]): boolean {
  return types.some((type) => type.item === INSTALL_REPAIR_TYPE);
}

/**
 * Part grades offered by default: the part the customer pays for decides the price and the
 * warranty, and the nota says which one went in.
 */
export const PART_GRADES = ['original', 'oem', 'kw'] as const;
export type PartGradeId = (typeof PART_GRADES)[number];

/** Repair types that fit a part, so each is offered in every default grade at its own warranty. */
const GRADED_REPAIR_TYPES: ReadonlySet<string> = new Set([
  'screen',
  'battery',
  'chargingPort',
  'camera',
  'audio',
  'buttons',
]);

/**
 * What the counter goes through with the customer before the phone goes home, instead of a separate
 * QC step: they tried it, and what was repaired works. The accessories left at intake come on top.
 */
export const HANDOVER_CHECKS = ['customerTried', 'repairWorks'] as const;
export type HandoverCheckId = (typeof HANDOVER_CHECKS)[number];

/** A ready-by choice's id is its number of days, or this for "not known yet". */
export const READY_UNKNOWN = 'unknown';
export const MAX_READY_DAYS = 60;
const READY_ID = /^(0|[1-9][0-9]?)$/;

/** Ids whose name the app's catalogs supply until the owner renames them. Brands are proper nouns. */
export const BUILT_IN_OPTION_IDS: Readonly<Record<IntakeOptionList, readonly string[]>> = {
  checks: INTAKE_CHECKS,
  accessories: PERIPHERALS,
  photoAngles: INTAKE_PHOTO_SLOTS,
  brands: [],
  readyBy: [],
  repairTypes: [...REPAIR_TYPES.map((type) => type.id), INSTALL_REPAIR_TYPE],
  handoverChecks: HANDOVER_CHECKS,
  grades: PART_GRADES,
};

/** The most an owner can put on one list: past this, the intake screen stops being quick. */
export const MAX_OPTIONS = 40;
export const MAX_LABEL = 60;

/** Lists the intake cannot do without: a ticket always has evidence photos and a ready-by answer. */
export const NON_EMPTY_LISTS: ReadonlySet<IntakeOptionList> = new Set(['photoAngles', 'readyBy']);

const builtIn = (id: string): IntakeOption => ({ id, label: null });

const builtInRepairType = (
  type: (typeof REPAIR_TYPES)[number],
  warrantyDays: number,
): IntakeOption => ({
  ...type,
  warrantyDays,
  label: null,
  ...(GRADED_REPAIR_TYPES.has(type.id)
    ? { grades: PART_GRADES.map((id) => ({ id, warrantyDays })) }
    : {}),
});

/** The lists before the owner first changes them: what intake offered when it was fixed in code. */
export const DEFAULT_INTAKE_OPTIONS: IntakeOptionLists = {
  checks: INTAKE_CHECKS.map(builtIn),
  accessories: PERIPHERALS.map(builtIn),
  photoAngles: INTAKE_PHOTO_SLOTS.map(builtIn),
  brands: COMMON_BRANDS.map((name) => ({ id: name.toLowerCase(), label: name })),
  readyBy: ['0', '1', '3', READY_UNKNOWN].map(builtIn),
  repairTypes: REPAIR_TYPES.map((type) => builtInRepairType(type, type.warrantyDays)),
  handoverChecks: HANDOVER_CHECKS.map(builtIn),
  grades: PART_GRADES.map(builtIn),
};

/**
 * The built-in repair types as apps before 2027-01-01 offer them: parts replaced with a month's
 * warranty, a fix without new parts with two weeks. What such an app promised a customer stands.
 */
export const EARLIER_REPAIR_TYPES: readonly IntakeOption[] = REPAIR_TYPES.map((type) =>
  builtInRepairType(
    type,
    GRADED_REPAIR_TYPES.has(type.id) ? 30 : type.id === 'noPower' ? 14 : type.warrantyDays,
  ),
);

export const NOTHING_HIDDEN: IntakeOptionSettings['hidden'] = {
  checks: [],
  accessories: [],
  photoAngles: [],
  brands: [],
  readyBy: [],
  repairTypes: [],
  handoverChecks: [],
  grades: [],
};

/** Days until a ready-by choice, or null for "not known yet" (and for anything unreadable). */
export function readyDays(id: string): number | null {
  return READY_ID.test(id) && Number(id) <= MAX_READY_DAYS ? Number(id) : null;
}

export function readyId(days: number | null): string {
  return days === null ? READY_UNKNOWN : String(days);
}

export function isReadyId(id: string): boolean {
  return id === READY_UNKNOWN || readyDays(id) !== null;
}

/** Ready-by choices read soonest first, with "not known yet" last. */
export function sortReadyOptions(items: readonly IntakeOption[]): IntakeOption[] {
  const rank = (item: IntakeOption): number => readyDays(item.id) ?? Number.MAX_SAFE_INTEGER;
  return [...items].sort((a, b) => rank(a) - rank(b));
}

/**
 * What the counter at this store is offered: the franchise list without the store's hidden items.
 * A store cannot hide its way to no photo angles or no ready-by choice; if hiding would leave one
 * of those empty (the owner removed the last visible item later), the whole list shows instead.
 */
export function storeIntakeOptions(settings: IntakeOptionSettings): IntakeOptionLists {
  const pick = (list: IntakeOptionList): readonly IntakeOption[] => {
    const hidden = new Set(settings.hidden[list]);
    const shown = settings.lists[list].filter((item) => !hidden.has(item.id));
    return shown.length === 0 && NON_EMPTY_LISTS.has(list) ? settings.lists[list] : shown;
  };
  return {
    checks: pick('checks'),
    accessories: pick('accessories'),
    photoAngles: pick('photoAngles'),
    brands: pick('brands'),
    readyBy: pick('readyBy'),
    repairTypes: pick('repairTypes'),
    handoverChecks: pick('handoverChecks'),
    grades: pick('grades'),
  };
}

/** What would be wrong with saving `items` as `list`. Empty means it can be saved. */
export type IntakeOptionProblem =
  | 'emptyLabel'
  | 'labelTooLong'
  | 'duplicate'
  | 'tooMany'
  | 'empty'
  | 'notBuiltIn'
  | 'badReadyBy'
  | 'badWarranty';

const isWarrantyDays = (days: number | undefined): days is number =>
  days !== undefined && Number.isInteger(days) && days >= 0 && days <= MAX_WARRANTY_DAYS;

/** Whether `item` carries a repair type's terms exactly when `list` is the repair types. */
function termsFit(list: IntakeOptionList, item: IntakeOption): boolean {
  if (list !== 'repairTypes') {
    return (
      item.warrantyDays === undefined && item.needsVideo === undefined && item.grades === undefined
    );
  }
  const grades = item.grades ?? [];
  return (
    isWarrantyDays(item.warrantyDays) &&
    typeof item.needsVideo === 'boolean' &&
    grades.every((grade) => isWarrantyDays(grade.warrantyDays)) &&
    new Set(grades.map((grade) => grade.id)).size === grades.length
  );
}

/**
 * The rules a franchise list must meet, checked by the command and shown by the editor. `nameOf`
 * gives an item's visible name so duplicates are found as the owner reads them; the command passes
 * the stored label or id, the editor the translated name.
 */
export function intakeListProblems(
  list: IntakeOptionList,
  items: readonly IntakeOption[],
  nameOf: (item: IntakeOption) => string = (item) => item.label ?? item.id,
): IntakeOptionProblem[] {
  const problems = new Set<IntakeOptionProblem>();
  if (items.length > MAX_OPTIONS) problems.add('tooMany');
  if (items.length === 0 && NON_EMPTY_LISTS.has(list)) problems.add('empty');
  const seenIds = new Set<string>();
  const seenNames = new Set<string>();
  for (const item of items) {
    if (!termsFit(list, item)) problems.add('badWarranty');
    if (list === 'readyBy') {
      if (item.label !== null || !isReadyId(item.id)) problems.add('badReadyBy');
    } else if (item.label === null) {
      if (!BUILT_IN_OPTION_IDS[list].includes(item.id)) problems.add('notBuiltIn');
    } else if (item.label.trim() === '') {
      problems.add('emptyLabel');
    } else if (item.label.trim().length > MAX_LABEL) {
      problems.add('labelTooLong');
    }
    const name = nameOf(item).trim().toLocaleLowerCase('id');
    if (seenIds.has(item.id) || (name !== '' && seenNames.has(name))) problems.add('duplicate');
    seenIds.add(item.id);
    seenNames.add(name);
  }
  return [...problems];
}

/** Two lists are the same when they hold the same items, named and set the same, in one order. */
export function sameOptions(a: readonly IntakeOption[], b: readonly IntakeOption[]): boolean {
  return (
    a.length === b.length &&
    a.every((item, i) => {
      const other = b[i]!;
      return (
        item.id === other.id &&
        item.label === other.label &&
        item.warrantyDays === other.warrantyDays &&
        item.needsVideo === other.needsVideo &&
        sameGrades(item.grades ?? [], other.grades ?? [])
      );
    })
  );
}

/** One list as a save recorded it: the whole list, and the list the owner changed it from. */
export interface SavedList {
  readonly items: readonly IntakeOption[];
  /** Missing on a save made before this was recorded: it replaces the list whole. */
  readonly before?: readonly IntakeOption[] | undefined;
}

const sameOption = (a: IntakeOption, b: IntakeOption): boolean => sameOptions([a], [b]);

/** Whether the items two lists share stand in the same order in both. */
function sameOrder(a: readonly IntakeOption[], b: readonly IntakeOption[]): boolean {
  const ids = (one: readonly IntakeOption[], other: readonly IntakeOption[]): string[] =>
    one.flatMap(({ id }) => (other.some((item) => item.id === id) ? [id] : []));
  return ids(a, b).join(' ') === ids(b, a).join(' ');
}

/**
 * The list after a save, over the list as it stands (null before any save). Two PCs may change one
 * list while neither knows of the other's save, so a save does only what its owner did: what they
 * added, took off, renamed or moved. An item both changed ends as the later save has it.
 */
export function listAfterSave(
  list: IntakeOptionList,
  { items, before }: SavedList,
  current: readonly IntakeOption[] | null,
): readonly IntakeOption[] {
  if (before === undefined || current === null || sameOptions(before, current)) return items;
  const find = (from: readonly IntakeOption[], id: string) => from.find((item) => item.id === id);
  // The same new item added on both PCs is one item.
  const names = new Set(
    items.flatMap(({ id, label }) =>
      label === null || find(before, id) !== undefined ? [] : [label.trim().toLowerCase()],
    ),
  );
  const kept = new Map<string, IntakeOption>();
  for (const item of items) {
    const was = find(before, item.id);
    const now = find(current, item.id);
    const untouched = was !== undefined && sameOption(was, item);
    if (!untouched) kept.set(item.id, item);
    else if (now !== undefined) kept.set(item.id, now);
  }
  for (const item of current) {
    if (find(before, item.id) !== undefined || kept.has(item.id)) continue;
    if (item.label !== null && names.has(item.label.trim().toLowerCase())) continue;
    kept.set(item.id, item);
  }
  // Whoever moved items sets the order; the other list's items follow the one they stood after.
  const [lead, rest] = sameOrder(before, items) ? [current, items] : [items, current];
  const order = lead.flatMap(({ id }) => (kept.has(id) ? [id] : []));
  rest.forEach(({ id }, n) => {
    if (!kept.has(id) || order.includes(id)) return;
    const after = rest
      .slice(0, n)
      .reverse()
      .find((item) => order.includes(item.id));
    order.splice(after === undefined ? 0 : order.indexOf(after.id) + 1, 0, id);
  });
  const merged = order.map((id) => kept.get(id)!);
  const sorted = list === 'readyBy' ? sortReadyOptions(merged) : merged;
  // A list no owner could save (too long, or empty where intake needs one): the later save stands.
  const problems = intakeListProblems(list, sorted);
  return problems.includes('tooMany') || problems.includes('empty') ? items : sorted;
}

/** What a store hides of a list after a save, by the same rule as `listAfterSave`. */
export function hiddenAfterSave(
  { hidden, before }: { readonly hidden: readonly string[]; readonly before?: readonly string[] },
  current: readonly string[],
): readonly string[] {
  if (before === undefined) return hidden;
  return [
    ...current.filter((id) => hidden.includes(id) || !before.includes(id)),
    ...hidden.filter((id) => !before.includes(id) && !current.includes(id)),
  ];
}

function sameGrades(a: readonly GradeTerms[], b: readonly GradeTerms[]): boolean {
  return (
    a.length === b.length &&
    a.every((grade, i) => grade.id === b[i]!.id && grade.warrantyDays === b[i]!.warrantyDays)
  );
}

/**
 * The grades the counter picks from for a repair type: those it offers that are on the grades list,
 * in the list's order, each with the grade's name and the type's warranty for it. Empty: the type
 * asks for no grade, also when every grade it named was taken off the list since.
 */
export function gradeChoices(
  type: IntakeOption,
  grades: readonly IntakeOption[],
): (IntakeOption & { readonly warrantyDays: number })[] {
  const terms = type.grades ?? [];
  return grades.flatMap((grade) => {
    const term = terms.find((t) => t.id === grade.id);
    return term === undefined
      ? []
      : [{ id: grade.id, label: grade.label, warrantyDays: term.warrantyDays }];
  });
}

/**
 * A recorded list item as a ticket stored it: v1 tickets kept a built-in id alone, later ones the
 * id with the label it showed.
 */
export function recordedOption(value: unknown): { item: string; label: string | null } {
  if (typeof value === 'string') return { item: value, label: null };
  const { item, label } = value as { item: string; label?: string | null };
  return { item, label: label ?? null };
}

/** A repair type as a servisan recorded it: the name it showed and its terms then. */
export interface RecordedRepairType {
  readonly item: string;
  readonly label: string | null;
  /** The warranty it was given: the picked grade's, or the type's own when it asks for none. */
  readonly warrantyDays: number;
  readonly needsVideo: boolean;
  /**
   * The part grade the customer agreed to, with the name it showed; null when the type asks for
   * none. Absent on servisan recorded before grades.
   */
  readonly grade?: RecordedGrade | null | undefined;
}

export interface RecordedGrade {
  readonly item: string;
  readonly label: string | null;
}

/** The picked grade's id, or null: how two recordings of one type are told apart. */
export const gradeOf = (type: Pick<RecordedRepairType, 'grade'>): string | null =>
  type.grade?.item ?? null;

/** Whether any of these repair types asks for the customer's ownership video. */
export function needsOwnershipVideo(
  types: readonly Pick<RecordedRepairType, 'needsVideo'>[],
): boolean {
  return types.some((type) => type.needsVideo);
}

/** The grade picked for each repair type that asks for one, by repair type id. */
export type GradePicks = Readonly<Record<string, string>>;

/**
 * The repair types picked by id, as a servisan records them. A type the servisan already has, in the
 * same grade, keeps the terms it was given, so the owner changing a warranty later never changes one
 * already promised; a new one, or one in another grade, takes its terms from `offered` (the owner's
 * list now) and the grade picked for it from `grades`. Returns the first id that is neither on the
 * list nor kept (`unknown`), or that asks for a grade and has none or one it does not offer
 * (`gradeNeeded`), so the caller can refuse it.
 */
export function recordRepairTypes(
  ids: readonly string[],
  offered: readonly IntakeOption[],
  kept: readonly RecordedRepairType[] = [],
  picks: GradePicks = {},
  grades: readonly IntakeOption[] = [],
):
  | { readonly types: RecordedRepairType[] }
  | { readonly unknown: string }
  | { readonly gradeNeeded: string } {
  const types: RecordedRepairType[] = [];
  for (const id of ids) {
    const pick = Object.hasOwn(picks, id) ? picks[id]! : null;
    const recorded = kept.find((type) => type.item === id);
    const option = offered.find((item) => item.id === id);
    // A type the list no longer offers can only stay as it was.
    if (recorded !== undefined && (gradeOf(recorded) === pick || option === undefined)) {
      types.push(recorded);
      continue;
    }
    if (option === undefined) return { unknown: id };
    const choices = gradeChoices(option, grades);
    const base = {
      item: option.id,
      label: option.label,
      needsVideo: option.needsVideo ?? false,
    };
    // A type that asks no grade (any more) records none, whatever was picked for it.
    if (choices.length === 0) {
      const same = recorded !== undefined && gradeOf(recorded) === null;
      types.push(
        same ? recorded : { ...base, warrantyDays: option.warrantyDays ?? 0, grade: null },
      );
      continue;
    }
    const grade = choices.find((choice) => choice.id === pick);
    if (grade === undefined) return { gradeNeeded: id };
    types.push({
      ...base,
      warrantyDays: grade.warrantyDays,
      grade: { item: grade.id, label: grade.label },
    });
  }
  return { types };
}

const DAY_MS = 86_400_000;

/**
 * When a repair type's warranty ends: its days after the phone went home (owner decision: warranty
 * counts from pickup), at the end of that store day. Null without a warranty, or while the phone is still in the store.
 */
export function warrantyEnds(
  type: Pick<RecordedRepairType, 'warrantyDays'>,
  returnedAt: number | null,
): number | null {
  return type.warrantyDays === 0 || returnedAt === null
    ? null
    : storeDayBounds(returnedAt + type.warrantyDays * DAY_MS).end - 1;
}

/**
 * The last moment a servisan that went home can be claimed for free: the latest end among its
 * types' warranties. Null when none of them carries a warranty, or the phone is still in the store.
 */
export function warrantyUntil(
  types: readonly Pick<RecordedRepairType, 'warrantyDays'>[],
  returnedAt: number | null,
): number | null {
  let until: number | null = null;
  for (const type of types) {
    const ends = warrantyEnds(type, returnedAt);
    if (ends !== null && (until === null || ends > until)) until = ends;
  }
  return until;
}

/** Whether two recorded lists are the same types in the same order. */
export function sameRepairTypes(
  a: readonly RecordedRepairType[],
  b: readonly RecordedRepairType[],
): boolean {
  return (
    a.length === b.length &&
    a.every((type, i) => type.item === b[i]!.item && gradeOf(type) === gradeOf(b[i]!))
  );
}

/**
 * The repair types a servisan can be changed to: the store's list, then any it already has that the
 * list no longer offers (renamed, hidden or removed since), so they can be kept or taken off.
 */
export function repairTypeChoices(
  offered: readonly IntakeOption[],
  recorded: readonly RecordedRepairType[],
): IntakeOption[] {
  const ids = new Set(offered.map((option) => option.id));
  const kept = recorded
    .filter((type) => !ids.has(type.item))
    .map((type) => ({
      id: type.item,
      label: type.label,
      warrantyDays: type.warrantyDays,
      needsVideo: type.needsVideo,
    }));
  return [...offered, ...kept];
}

/**
 * One line the counter goes through with the customer at handover, as the servisan records it: a
 * check from the owner's list, or an accessory left at intake coming back, named as it was shown.
 */
export interface HandoverCheck {
  readonly kind: 'check' | 'accessory';
  readonly item: string;
  readonly label: string | null;
  readonly done: boolean;
}

/**
 * What the counter goes through before the phone goes home: the store's handover checks on a
 * repaired phone (a cancelled one was not repaired, so there is nothing to try), then every
 * accessory left with it at intake. Nothing is ticked yet.
 */
export function handoverChecklist(
  outcome: string | null,
  accessories: readonly { readonly item: string; readonly label: string | null }[],
  offered: readonly IntakeOption[],
): HandoverCheck[] {
  const checks = outcome === 'repaired' ? offered : [];
  return [
    ...checks.map(({ id, label }) => ({ kind: 'check' as const, item: id, label, done: false })),
    ...accessories.map(({ item, label }) => ({
      kind: 'accessory' as const,
      item,
      label,
      done: false,
    })),
  ];
}

/**
 * Why a handover checklist cannot go through, or null. Every accessory left at intake must be on
 * it, so none can quietly go missing; anything not ticked needs the handover note to say why.
 */
export function handoverProblem(
  checklist: readonly HandoverCheck[],
  accessories: readonly { readonly item: string }[],
  note: string,
): 'handoverAccessories' | 'handoverNoteNeeded' | null {
  const listed = new Set(
    checklist.filter((line) => line.kind === 'accessory').map((line) => line.item),
  );
  if (accessories.some(({ item }) => !listed.has(item))) return 'handoverAccessories';
  if (checklist.some((line) => !line.done) && note.trim() === '') return 'handoverNoteNeeded';
  return null;
}
