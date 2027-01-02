// The phones a part fits, picked from the phone catalog the intake uses, on the phone and the PC:
// type a few letters, pick the model. A phone the catalog does not know can still be added as typed.
import { useLiveQuery, useSettledValue, type LiveSource } from '../screen-kit/index.js';
import { compactModel, fitsPhone, namesModelNumbers } from '../shared/model-key.js';

import { MAX_PART_FITS } from './constants.js';
import type { PhoneModelOption } from './model-option.js';
import type { ItemFitRow } from './queries.js';
import { useInventoryRuntime } from './runtime.js';

const SUGGESTIONS = 5;
/** Asked for a sheet's cell, whose menu scrolls. */
const SHEET_LOOKUP = 20;

export const fitKey = (fit: ItemFitRow): string => compactModel(fit.brand, fit.model);

/** "Samsung Galaxy A14", or the model alone when it was typed without a brand. */
export function fitLabel(fit: ItemFitRow): string {
  return `${fit.brand} ${fit.model}`.trim();
}

export interface ModelSuggestion {
  readonly value: string;
  readonly caption: string | undefined;
  /** Not surely the phone typed: only near it, or one of several makers' ("a5"). */
  readonly close: boolean;
}

/**
 * The phones a sheet's cell offers for what is typed in it: that very phone first, then the
 * closest. Written without a comma ("Y51 (2020 September)"), which ends a phone in a cell;
 * the sheet reads that as the same phone.
 */
export async function suggestModels(
  search: NonNullable<ModelCatalog['search']>,
  typed: string,
): Promise<readonly ModelSuggestion[]> {
  // However staff wrote it: "a14" and "samsung a14" are the Galaxy A14, before the A14 5G.
  const isTyped = (option: PhoneModelOption): boolean =>
    fitsPhone({ brand: '', model: typed }, option);
  const found = (await search(typed, SHEET_LOOKUP)).filter((option) =>
    namesModelNumbers(option, typed),
  );
  const offer = (close: boolean) => (option: PhoneModelOption) => ({
    value: fitLabel(option).replace(/[,;]/g, ''),
    // The name already starts with the maker.
    caption: option.caption.split(' · ').slice(1).join(' · ') || undefined,
    close,
  });
  const same = found.filter(isTyped);
  return [
    ...same.map(offer(same.length > 1)),
    ...found.filter((option) => !isTyped(option)).map(offer(true)),
  ];
}

export interface ModelOptions {
  /** Catalog models matching the text, not yet picked. */
  readonly suggestions: readonly PhoneModelOption[];
  /** The text can be added as typed: the catalog has no such spelling and it is not picked yet. */
  readonly offerTyped: boolean;
  /** The catalog is reachable here (else only typed models can be added). */
  readonly hasCatalog: boolean;
  /** As many phones as one item may list. */
  readonly full: boolean;
  /** The suggestions answer the text as typed now, not text from a moment ago. */
  readonly current: boolean;
}

/** The phone catalog a picker searches, and the runtime whose changes re-run the search. */
export interface ModelCatalog {
  readonly source: LiveSource;
  /** Absent where the catalog cannot be reached: only typed models can be added then. */
  readonly search:
    ((text: string, limit: number) => Promise<readonly PhoneModelOption[]>) | undefined;
}

/** The parts list's catalog: the one its runtime was given. */
export function useInventoryCatalog(): ModelCatalog {
  const runtime = useInventoryRuntime();
  return { source: runtime, search: runtime.searchModels };
}

export function useModelOptions(
  catalog: ModelCatalog,
  text: string,
  value: readonly ItemFitRow[],
): ModelOptions {
  const { search } = catalog;
  const typed = text.trim();
  const settled = useSettledValue(typed);
  const searchText = typed === '' ? '' : settled;
  const found = useLiveQuery(
    catalog.source,
    async () =>
      searchText === '' || search === undefined
        ? []
        : search(searchText, SUGGESTIONS + value.length),
    `fitModels:${searchText}`,
  );
  const picked = new Set(value.map(fitKey));
  // A model number typed is that phone's: "A14" never offers the A54 or the A15 a typo away.
  const suggestions = (found.status === 'ready' ? found.data : [])
    .filter((option) => !picked.has(fitKey(option)) && namesModelNumbers(option, typed))
    .slice(0, SUGGESTIONS);
  const typedKey = compactModel(typed);
  // A phone already picked is never offered again as typed ("A14" beside a picked Galaxy A14).
  const spelled = (fit: { readonly brand: string; readonly model: string }): string[] => [
    fitKey(fit),
    compactModel(fit.model),
    compactModel(fit.model.replace(/^\S+\s+/, '')),
  ];
  return {
    suggestions,
    offerTyped:
      typed !== '' && ![...value, ...suggestions].some((fit) => spelled(fit).includes(typedKey)),
    hasCatalog: search !== undefined,
    full: value.length >= MAX_PART_FITS,
    current: settled === typed && found.status !== 'loading',
  };
}
