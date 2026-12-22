// The repair price list's rules for the screens, the same on the phone and the PC: who may change
// what, the repair types a row can be for, how a row reads, and the form that adds or changes one
// (its checks, the rows it would repeat, and saving the list's price and this store's together).
// Each app only draws them.
import { useMemo, useState } from 'react';

import { useActionRunner, useSettledValue, type ActionRunner } from '../screen-kit/index.js';

import { tn } from './i18n.js';
import { gradeChoices, storeIntakeOptions } from './intake-options.js';
import { optionLabel } from './labels.js';
import { catalogModelSearch } from './model-search.js';
import {
  priceAbilities,
  priceGradeLabel,
  priceModelsText,
  priceTitle,
  priceTypeLabel,
  repeatedModels,
  type PriceAbilities,
  type PriceType,
} from './price-terms.js';
import { priceModelLabel, type PriceModel, type PriceRow } from './prices.queries.js';
import type { PriceGapRow } from './price-gaps.queries.js';

export {
  priceAbilities,
  priceGradeHeader,
  priceGradeLabel,
  priceModelsText,
  priceTitle,
  priceTypeLabel,
  repeatedModels,
  type PriceAbilities,
  type PriceType,
} from './price-terms.js';
import { useIntakeOptionSettings, useRepairQuery, useRepairRuntime } from './runtime.js';
import type { ModelCatalog } from '../inventory/model-options.js';

/**
 * The repair types a price can be for: the owner's whole list when editing it (a type one store
 * hides is still quoted at the others), only this store's when reading it. A row for a type no
 * longer on the list keeps its id as its name, so it can still be found and removed.
 */
export function usePriceTypes(scope: 'business' | 'store'): readonly PriceType[] | null {
  const settings = useIntakeOptionSettings();
  return useMemo(() => {
    if (settings.status !== 'ready') return null;
    const types =
      scope === 'business'
        ? settings.data.lists.repairTypes
        : storeIntakeOptions(settings.data).repairTypes;
    return types.map((type) => ({ id: type.id, label: optionLabel('repairTypes', type) }));
  }, [settings, scope]);
}

/** The phone catalog a price row's phones are picked from: the intake's. */
export function useRepairCatalog(): ModelCatalog {
  const runtime = useRepairRuntime();
  return useMemo(() => ({ source: runtime, search: catalogModelSearch(runtime) }), [runtime]);
}

/** The owner's part grades, and those each repair type is done in (none: it asks no grade). */
export interface PriceGrades {
  readonly all: readonly PriceType[];
  readonly forType: (repairType: string) => readonly PriceType[];
}

/** The part grades a price can name: the owner's `grades` list, as the intake offers them. */
export function usePriceGrades(): PriceGrades | null {
  const settings = useIntakeOptionSettings();
  return useMemo(() => {
    if (settings.status !== 'ready') return null;
    const { grades, repairTypes } = settings.data.lists;
    const named = (option: { id: string; label: string | null }): PriceType => ({
      id: option.id,
      label: optionLabel('grades', option),
    });
    return {
      all: grades.map(named),
      forType: (repairType) => {
        const type = repairTypes.find((t) => t.id === repairType);
        return type === undefined ? [] : gradeChoices(type, grades).map(named);
      },
    };
  }, [settings]);
}

// ── the form ───────────────────────────────────────────────────────────────────────────────────

export interface PriceDraft {
  readonly repairType: string;
  readonly models: readonly PriceModel[];
  /** The part grade's id; null for none. */
  readonly grade: string | null;
  /** 0 while nothing is typed. */
  readonly amount: number;
  /** This store's own price; null charges the list's. */
  readonly storeAmount: number | null;
}

export type PriceProblem = 'repairType' | 'models' | 'amount' | 'storeAmount' | 'repeated';

/** Where a new row starts: empty, or a copy of another for more phones ("Salin ke HP lain"). */
export type PriceStart =
  | { readonly kind: 'new' }
  | { readonly kind: 'edit'; readonly row: PriceRow }
  | { readonly kind: 'copy'; readonly row: PriceRow }
  /** A repair the list has no price for yet ("Belum ada harga"), with what it was charged. */
  | { readonly kind: 'gap'; readonly gap: PriceGapRow }
  /** A line read from a photo of the shop's own list ("Isi dari foto"), to complete and save. */
  | { readonly kind: 'read'; readonly draft: PriceDraft; readonly note: string };

function draftFrom(start: PriceStart): PriceDraft {
  if (start.kind === 'new') {
    return { repairType: '', models: [], grade: null, amount: 0, storeAmount: null };
  }
  if (start.kind === 'read') return start.draft;
  if (start.kind === 'gap') {
    const { gap } = start;
    return {
      repairType: gap.repairType,
      models: [{ brand: gap.brand, model: gap.model }],
      grade: gap.grade,
      amount: gap.suggested ?? 0,
      storeAmount: null,
    };
  }
  const { row } = start;
  return {
    repairType: row.repairType,
    models: start.kind === 'copy' ? [] : row.models,
    grade: row.grade,
    amount: row.listAmount,
    storeAmount: start.kind === 'copy' ? null : row.storeAmount,
  };
}

export interface PriceForm {
  readonly draft: PriceDraft;
  readonly set: (patch: Partial<PriceDraft>) => void;
  /** The row being changed; null while adding. */
  readonly row: PriceRow | null;
  readonly abilities: PriceAbilities;
  /** What blocks saving, once saving was tried (or a repeat, at once). */
  readonly problems: ReadonlySet<PriceProblem>;
  /** The phones another row already prices like this. */
  readonly repeated: readonly PriceModel[];
  readonly dirty: boolean;
  readonly runner: ActionRunner;
  /** Resolves the saved row's title once saved, undefined when it was not. */
  readonly save: (another?: boolean) => Promise<string | undefined>;
  readonly remove: () => Promise<boolean>;
}

export function usePriceForm(
  start: PriceStart,
  types: readonly PriceType[] | null,
  grades: PriceGrades | null,
): PriceForm {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  const abilities = useMemo(() => priceAbilities(runtime.hasPermission), [runtime]);
  const row = start.kind === 'edit' ? start.row : null;
  const [initial, setInitial] = useState(() => draftFrom(start));
  const [draft, setDraft] = useState(initial);
  const [tried, setTried] = useState(false);

  // The rows already pricing these phones, to warn before a second price for the same repair.
  const settledModels = useSettledValue(draft.models);
  const others = useRepairQuery(
    async (rt) =>
      settledModels.length === 0 || draft.repairType === ''
        ? []
        : (
            await rt.query('pricesForModels', {
              models: settledModels.map(({ brand, model }) => ({ brand, model })),
              repairType: draft.repairType,
            })
          ).rows,
    `pricesForModels:${draft.repairType}:${settledModels.map(priceModelLabel).join('\u0000')}`,
  );
  const repeated = repeatedModels(
    draft,
    others.status === 'ready' ? others.data : [],
    row?.id ?? null,
  );

  const problems = new Set<PriceProblem>();
  if (repeated.length > 0) problems.add('repeated');
  if (tried) {
    if (draft.repairType === '') problems.add('repairType');
    if (draft.models.length === 0) problems.add('models');
    if (draft.amount <= 0) problems.add('amount');
    if (draft.storeAmount !== null && draft.storeAmount <= 0) problems.add('storeAmount');
  }
  const listChanged =
    draft.repairType !== initial.repairType ||
    draft.grade !== initial.grade ||
    draft.amount !== initial.amount ||
    priceModelsText(draft.models) !== priceModelsText(initial.models);
  const storeChanged = draft.storeAmount !== initial.storeAmount;
  const dirty = listChanged || storeChanged;

  const save = async (another = false): Promise<string | undefined> => {
    setTried(true);
    const blocked =
      repeated.length > 0 ||
      draft.repairType === '' ||
      draft.models.length === 0 ||
      draft.amount <= 0 ||
      (draft.storeAmount !== null && draft.storeAmount <= 0);
    if (blocked) return undefined;
    const title = priceTitle(
      priceTypeLabel(types, draft.repairType),
      priceGradeLabel(grades?.all ?? null, draft.grade),
    );
    const saved = await runner.run(async () => {
      let priceId = row?.id;
      if (abilities.edit && (listChanged || row === null)) {
        const result = await runtime.run('savePrices', {
          rows: [
            {
              ...(priceId === undefined ? {} : { priceId }),
              repairType: draft.repairType,
              models: draft.models.map(({ brand, model }) => ({ brand, model })),
              grade: draft.grade,
              amount: draft.amount,
            },
          ],
        });
        priceId = result.priceIds[0];
      }
      if (abilities.store && storeChanged && priceId !== undefined) {
        await runtime.run('setStorePrices', {
          prices: [{ priceId, amount: draft.storeAmount }],
        });
      }
      return true;
    });
    if (saved === undefined) return undefined;
    if (another) {
      // The next row of a run is usually the same repair on the same phones in the next grade.
      const offered = grades?.forType(draft.repairType) ?? [];
      const at = offered.findIndex((grade) => grade.id === draft.grade);
      const nextGrade = at === -1 ? null : (offered[at + 1]?.id ?? null);
      const next: PriceDraft = { ...draft, grade: nextGrade, amount: 0, storeAmount: null };
      setInitial(next);
      setDraft(next);
      setTried(false);
    } else {
      setInitial(draft);
    }
    return title;
  };

  const remove = async (): Promise<boolean> => {
    if (row === null) return false;
    const done = await runner.run(() => runtime.run('removePrices', { priceIds: [row.id] }));
    if (done === undefined) return false;
    setInitial(draft);
    return true;
  };

  return {
    draft,
    set: (patch) =>
      setDraft((current) => {
        const next = { ...current, ...patch };
        // A grade the new repair type is not done in is dropped with the type.
        const offered = grades?.forType(next.repairType) ?? [];
        return next.grade !== null && !offered.some((grade) => grade.id === next.grade)
          ? { ...next, grade: null }
          : next;
      }),
    row,
    abilities,
    problems,
    repeated,
    dirty,
    runner,
    save,
    remove,
  };
}

/** A store owner's own price for one row of the list: on, its amount, and saving it. */
export interface StorePriceForm {
  readonly own: boolean;
  readonly setOwn: (own: boolean) => void;
  readonly amount: number | null;
  readonly setAmount: (amount: number | null) => void;
  /** Turned on with no amount yet: nothing to save. */
  readonly missing: boolean;
  readonly dirty: boolean;
  readonly runner: ActionRunner;
  /** True once saved, or when there was nothing to change. */
  readonly save: () => Promise<boolean>;
}

export function useStorePriceForm(row: PriceRow): StorePriceForm {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  const [own, setOwn] = useState(row.storeAmount !== null);
  const [amount, setAmount] = useState<number | null>(row.storeAmount ?? row.listAmount);
  const next = own ? amount : null;
  const dirty = next !== row.storeAmount;
  const missing = own && (amount === null || amount <= 0);
  const save = async (): Promise<boolean> => {
    if (missing) return false;
    if (!dirty) return true;
    const done = await runner.run(() =>
      runtime.run('setStorePrices', { prices: [{ priceId: row.id, amount: next }] }),
    );
    return done !== undefined;
  };
  return { own, setOwn, amount, setAmount, missing, dirty, runner, save };
}

/** What a price problem says, under its field. */
export function priceProblemText(
  problem: PriceProblem,
  repeated: readonly PriceModel[] = [],
  /** The row's title ("Ganti layar (Original)"), named by a repeated phone's message. */
  title = '',
): string {
  switch (problem) {
    case 'repairType':
      return tn('repair.prices.problem.repairType');
    case 'models':
      return tn('repair.prices.problem.models');
    case 'amount':
    case 'storeAmount':
      return tn('repair.prices.problem.amount');
    case 'repeated':
      return tn('repair.prices.problem.repeated', {
        models: priceModelsText(repeated),
        price: title,
      });
  }
}
