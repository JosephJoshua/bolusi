// Prices Tanya AI filled in, the same for servisan and goods, on the phone and the PC: each old
// price beside its new one, saved in the chat only while every old one still stands. Read again
// later, a price already at its new amount is saved, and one at any other amount closes the card.
import { formatMoney, t } from '@bolusi/i18n';
import { useState } from 'react';

import { draftEndSaid, type DraftStanding } from './draft.js';
import type { ActionRunner } from './index.js';

/** Whose price changes: the business's list, or what the draft's store charges apart from it. */
export type PricesOf = 'business' | 'store';

export interface PriceChangeInput extends DraftStanding {
  readonly of: PricesOf;
  /** The stores whose own price stands over the ones that change. */
  readonly apart: readonly string[];
}

/** One price as its row shows it. */
export interface PriceStep {
  readonly key: string;
  readonly title: string;
  readonly detail: string | null;
  /** Null: it has no price of its own yet. */
  readonly beforeRp: number | null;
  readonly afterRp: number;
}

export type PriceChangeState =
  | { readonly kind: 'reading' }
  /** The prices still to change; one a first save already changed is not among them. */
  | { readonly kind: 'open'; readonly waiting: ReadonlySet<string> }
  | { readonly kind: 'saved' }
  | { readonly kind: 'closed'; readonly said: string; readonly tone: 'muted' | 'warning' };

/** How the change stands by the prices as they are now; `now` is null where they cannot be read. */
export function priceChangeState(
  draft: PriceChangeInput,
  steps: readonly PriceStep[],
  now: ReadonlyMap<string, number | null> | null,
): PriceChangeState {
  if (now === null) {
    return { kind: 'closed', said: t('auth.assistant.prices.unreadable'), tone: 'warning' };
  }
  if (draft.elsewhere === true) {
    const said = t('auth.assistant.prices.elsewhere', { store: draft.store?.name ?? '' });
    return { kind: 'closed', said, tone: 'warning' };
  }
  const priceOf = (step: PriceStep): number | null => now.get(step.key) ?? null;
  if (steps.every((step) => priceOf(step) === step.afterRp)) return { kind: 'saved' };
  if (draft.corrected !== undefined) {
    return {
      kind: 'closed',
      said: draftEndSaid(draft.corrected, t('auth.assistant.prices.corrected')),
      tone: 'muted',
    };
  }
  const waiting = steps.filter((step) => priceOf(step) !== step.afterRp);
  if (waiting.some((step) => priceOf(step) !== step.beforeRp)) {
    return { kind: 'closed', said: t('auth.assistant.prices.moved'), tone: 'warning' };
  }
  return { kind: 'open', waiting: new Set(waiting.map((step) => step.key)) };
}

/** Rows shown before "Lihat semua". */
const SHOWN = 6;

export interface PriceChangeCardProps {
  readonly draft: PriceChangeInput;
  /** "Harga servisan", "Harga jual". */
  readonly name: string;
  readonly steps: readonly PriceStep[];
  readonly state: PriceChangeState;
  /** New prices under what the item costs, said before saving. */
  readonly warnings?: readonly string[] | undefined;
  readonly runner: ActionRunner;
  readonly save: () => void;
}

/** What the card says and shows, for each app to draw. */
export function usePriceChangeCard({
  draft,
  name,
  steps,
  state,
  warnings = [],
}: PriceChangeCardProps) {
  const [all, setAll] = useState(false);
  const [only] = steps;
  const alone = steps.length === 1 && only !== undefined;
  return {
    title: state.kind === 'open' ? t('auth.assistant.prices.title', { name }) : name,
    headline: alone ? only.title : t('auth.assistant.prices.count', { count: steps.length }),
    place:
      draft.of === 'business' ? t('auth.assistant.prices.everyStore') : (draft.store?.name ?? ''),
    /** A row alone is named by the headline. */
    rows: (all ? steps : steps.slice(0, SHOWN)).map((step) => ({
      key: step.key,
      title: alone ? null : step.title,
      detail: step.detail,
      before: step.beforeRp === null ? null : formatMoney(step.beforeRp),
      after: formatMoney(step.afterRp),
      said:
        step.beforeRp === null
          ? t('auth.assistant.prices.new', { after: formatMoney(step.afterRp) })
          : t('auth.assistant.prices.fromTo', {
              before: formatMoney(step.beforeRp),
              after: formatMoney(step.afterRp),
            }),
    })),
    showAll:
      all || steps.length <= SHOWN
        ? null
        : {
            label: t('auth.assistant.prices.showAll', { count: steps.length }),
            onPress: () => setAll(true),
          },
    /** The stores it does not reach, said right under whose prices they are. */
    note:
      draft.apart.length === 0
        ? null
        : t('auth.assistant.prices.apart', { stores: draft.apart.join(', ') }),
    warning:
      state.kind === 'closed' && state.tone === 'warning'
        ? state.said
        : state.kind === 'open' && warnings.length > 0
          ? { said: t('auth.assistant.prices.belowCost'), items: warnings }
          : null,
    outcome:
      state.kind === 'saved'
        ? { said: t('auth.assistant.prices.saved'), tone: 'success' as const }
        : state.kind === 'closed' && state.tone === 'muted'
          ? { said: state.said, tone: 'muted' as const }
          : undefined,
    saveLabel:
      state.kind === 'open' && state.waiting.size > 1
        ? t('auth.assistant.prices.saveAll', { count: state.waiting.size })
        : t('auth.assistant.prices.save'),
  };
}
