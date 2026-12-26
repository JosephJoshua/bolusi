// A store cost Tanya AI filled in, confirmed where it was asked for: inside the chat. The card is the
// Kas form in short (`useCashMove`, so the same checks, limits and receipt), and the draft's own id
// is the record's id, so it is recorded once however often the conversation is opened again.
import { formatMoney } from '@bolusi/i18n';
import type { MediaRef } from '@bolusi/schemas';
import { useEffect, useState } from 'react';

import { APPROVAL_PERMISSION } from '../approvals/constants.js';
import { draftEndSaid, type DraftStanding } from '../screen-kit/draft.js';

import { useCashMove } from './cash-forms.js';
import { cashMoveHint, requestOf } from './cash-out.js';
import { useMoneyCategories } from './category-settings.js';
import { MONEY_APPROVAL_KIND } from './constants.js';
import { tm } from './i18n.js';
import { categoryName } from './kas.js';
import { useMoneyQuery, useMoneyRuntime, type MoneyRuntime } from './runtime.js';

/** The cost as the answer drafted it. */
export interface CostDraftInput extends DraftStanding {
  readonly amountRp: number | null;
  readonly reason: string;
  readonly categoryId: string | null;
  /** The photo of its receipt, where it was drafted from one. */
  readonly receipt?: MediaRef | null | undefined;
}

/** A cost as recorded or asked, which the person may have changed from the draft first. */
interface KeptCost {
  readonly amount: number;
  readonly reason: string;
  readonly category: string | null;
}

/** What became of a draft: recorded, or waiting on an owner. */
export interface CostDraftLanded {
  readonly stage: 'saved' | 'voided' | 'asked' | 'approved';
  readonly cost: KeptCost;
}

interface CostDraftFate {
  readonly landed: CostDraftLanded | null;
  /** The owner turned it down when it was asked. */
  readonly refused: boolean;
  /** The cost an earlier draft it corrects became, still standing in Kas. */
  readonly earlier: KeptCost | null;
}

const DAY_MS = 86_400_000;

/** What became of the drafts saved under these ids. */
async function draftFates(
  rt: MoneyRuntime,
  ids: readonly string[],
): Promise<ReadonlyMap<string, CostDraftLanded | 'refused'>> {
  const fates = new Map<string, CostDraftLanded | 'refused'>();
  const recorded = await rt.query('moneyEntries', {
    from: 0,
    to: Date.now() + DAY_MS,
    ids: [...ids],
  });
  for (const entry of recorded.rows) {
    fates.set(entry.id, {
      stage: entry.voidedBy === null ? 'saved' : 'voided',
      cost: { amount: entry.amount, reason: entry.reason ?? '', category: entry.category },
    });
  }
  if (!rt.approvals.hasPermission(APPROVAL_PERMISSION.use)) return fates;
  const mine = await rt.approvals.query('approvalRequests', { mine: true });
  for (const row of mine.rows) {
    const asked = row.kind === MONEY_APPROVAL_KIND.cashOut ? requestOf(row) : null;
    if (asked === null || !ids.includes(asked.entryId)) continue;
    // Newest first, and what is recorded says more than how it was asked for.
    const known = fates.get(asked.entryId);
    if (known !== undefined && known !== 'refused') continue;
    if (row.status === 'waiting' || row.status === 'approved') {
      fates.set(asked.entryId, {
        stage: row.status === 'waiting' ? 'asked' : 'approved',
        cost: asked,
      });
    } else if (row.status === 'rejected') fates.set(asked.entryId, 'refused');
  }
  return fates;
}

const standing = (fate: CostDraftLanded | 'refused' | undefined): KeptCost | null =>
  fate === undefined || fate === 'refused' || fate.stage === 'voided' ? null : fate.cost;

/** What the card says once there is nothing on it to save. */
export interface CostDraftClosed {
  readonly title: string;
  readonly headline: string | null;
  readonly lines: readonly string[];
  readonly warning: string | null;
  readonly outcome: {
    readonly said: string;
    readonly tone: 'success' | 'warning' | 'muted';
  } | null;
  /** Kas has what the card is about. */
  readonly inKas: boolean;
}

/**
 * How the draft's card stands: still being read, open to save (with why it is open again, where it
 * is), or closed. One that corrects a cost already in Kas opens once that cost is cancelled, so the
 * two are never both counted.
 */
export function useCostDraftCard(draft: CostDraftInput): {
  readonly entryId: string;
  /** The cost was recorded or asked: the card says so at once, before it is read back. */
  readonly land: (landed: CostDraftLanded) => void;
  readonly card:
    | { readonly kind: 'reading' }
    | { readonly kind: 'open'; readonly note: string | null }
    | ({ readonly kind: 'closed' } & CostDraftClosed);
} {
  const runtime = useMoneyRuntime();
  const lists = useMoneyCategories();
  const [own] = useState(() => runtime.newId());
  const entryId = draft.turnId ?? own;
  const [landed, setLanded] = useState<CostDraftLanded | null>(null);
  // Read back once: from then on the record speaks, so a cost the server refuses is not still said
  // to be in Kas.
  const [readBack, setReadBack] = useState(false);
  const read = useMoneyQuery(
    async (rt): Promise<CostDraftFate> => {
      const earlier = draft.replaces ?? [];
      const fates = await draftFates(rt, [entryId, ...earlier]);
      const fate = fates.get(entryId);
      return {
        landed: fate === undefined || fate === 'refused' ? null : fate,
        refused: fate === 'refused',
        earlier: earlier.map((id) => standing(fates.get(id))).find((cost) => cost !== null) ?? null,
      };
    },
    `costDraft:${[entryId, ...(draft.replaces ?? [])].join(',')}`,
  );
  const found = read.status === 'ready' ? read.data : null;
  const back = found !== null && found.landed !== null;
  useEffect(() => {
    if (back) setReadBack(true);
  }, [back]);
  const land = (next: CostDraftLanded): void => {
    setReadBack(false);
    setLanded(next);
  };

  const line = (cost: { readonly reason: string; readonly category: string | null }): string => {
    const category = lists.expense.find((item) => item.id === cost.category);
    return costLine(
      cost.reason,
      category === undefined ? tm('money.category.other') : categoryName('expense', category),
    );
  };
  const drafted = {
    title: tm('money.aiDraft.savedTitle'),
    headline: draft.amountRp === null ? null : formatMoney(draft.amountRp),
    lines: [
      draft.categoryId === null ? draft.reason : line({ ...draft, category: draft.categoryId }),
    ],
  };
  const closed = (
    said: Partial<Pick<CostDraftClosed, 'warning' | 'outcome' | 'inKas'>>,
  ): { readonly kind: 'closed' } & CostDraftClosed => ({
    kind: 'closed',
    ...drafted,
    warning: null,
    outcome: null,
    inKas: false,
    ...said,
  });

  const done = found?.landed ?? (readBack ? null : landed);
  if (done !== null) {
    const { stage, cost } = done;
    return {
      entryId,
      land,
      card: {
        ...closed({
          outcome: {
            said: tm(`money.aiDraft.${stage}`),
            tone: stage === 'saved' ? 'success' : stage === 'voided' ? 'muted' : 'warning',
          },
          inKas: true,
        }),
        headline: formatMoney(cost.amount),
        lines: [line(cost)],
      },
    };
  }
  if (read.status === 'loading') return { entryId, land, card: { kind: 'reading' } };
  if (draft.corrected !== undefined) {
    const outcome = {
      said: draftEndSaid(draft.corrected, tm('money.aiDraft.corrected')),
      tone: 'muted',
    } as const;
    return { entryId, land, card: closed({ outcome }) };
  }
  if (draft.elsewhere === true) {
    const warning = tm('money.aiDraft.elsewhere', { store: draft.store?.name ?? '' });
    return { entryId, land, card: closed({ warning }) };
  }
  if (found === null) {
    return { entryId, land, card: closed({ warning: tm('money.aiDraft.unreadable') }) };
  }
  if (found.earlier !== null) {
    const warning = tm('money.aiDraft.earlier', { amount: formatMoney(found.earlier.amount) });
    return { entryId, land, card: closed({ warning, inKas: true }) };
  }
  return {
    entryId,
    land,
    card: {
      kind: 'open',
      note: found.refused
        ? tm('money.aiDraft.refused')
        : readBack
          ? tm('money.aiDraft.returned')
          : null,
    },
  };
}

/** "Token listrik · Listrik & air", the category never split from its own words. */
function costLine(reason: string, category: string | null): string {
  return [reason, ...(category === null ? [] : [category.replace(/ /g, '\u00a0')])]
    .filter((part) => part !== '')
    .join(' · ');
}

/**
 * The draft still to save. It reads as a short card, and `edit` opens its fields; one with a field
 * left empty starts open. Its one button is the next step: photographing the receipt, then saving.
 */
export function useCostDraftForm(
  draft: CostDraftInput,
  entryId: string,
  onLanded: (landed: CostDraftLanded) => void,
) {
  const move = useCashMove(
    () =>
      onLanded({
        stage: move.ask.asking ? 'asked' : 'saved',
        cost: {
          amount: move.amount ?? 0,
          reason: move.reason.trim(),
          category: move.category ?? null,
        },
      }),
    {
      amountRp: draft.amountRp,
      reason: draft.reason,
      categoryId: draft.categoryId,
      aiTurnId: draft.turnId,
      entryId,
      receipt: draft.receipt ?? null,
    },
    false,
  );
  // The fields close as a complete cost is photographed: what is saved is read once, whole.
  const photograph = (): void => {
    if (move.missing === null || move.missing === 'money.move.hintReceipt') setEditing(false);
    move.takeReceipt();
  };
  const [editing, setEditing] = useState(
    draft.amountRp === null || draft.reason.trim() === '' || draft.categoryId === null,
  );
  // What the fields held as they were opened, to go back to.
  const [before, setBefore] = useState<{
    readonly digits: string;
    readonly reason: string;
    readonly category: string | null;
    readonly through: string | null;
  } | null>(null);
  const edit = (): void => {
    setBefore({
      digits: move.digits,
      reason: move.reason,
      category: move.category ?? null,
      through: move.throughChoices.length === 0 ? null : move.through,
    });
    setEditing(true);
  };
  const back = (): void => {
    if (before === null) return;
    move.setDigits(before.digits);
    move.setReason(before.reason);
    move.setCategory(before.category);
    if (before.through !== null) move.setThrough(before.through);
    setEditing(false);
  };
  const picked = move.categories.find((choice) => choice.id === move.category);
  const through = move.throughChoices.find((choice) => choice.value === move.through);
  const photographs = move.needsReceipt && move.receipt === null;
  return {
    move,
    editing,
    /** Opens the fields, or goes back from them with nothing changed; null where they must be filled. */
    turn: editing
      ? before === null
        ? null
        : { label: tm('money.aiDraft.cancelEdit'), press: back }
      : { label: tm('money.aiDraft.edit'), press: edit },
    headline: move.amount === null ? null : formatMoney(move.amount),
    /** What for and its category, then where the money comes from where there is a choice. */
    lines: [
      costLine(move.reason.trim(), picked?.name ?? null),
      ...(through !== undefined
        ? [`${move.throughLabel}: ${through.label.replace(/ /g, '\u00a0')}`]
        : move.fromDrawer !== null
          ? [move.fromDrawer]
          : []),
    ],
    /** What stops the button, else what comes next, else what the receipt's photo said. */
    hint:
      move.missing !== null && move.missing !== 'money.move.hintReceipt'
        ? (cashMoveHint(move) ?? null)
        : photographs
          ? tm('money.aiDraft.photoFirst')
          : (cashMoveHint(move) ??
            (move.receiptNote?.warning === false ? move.receiptNote.text : null)),
    primary: photographs
      ? { photo: true, label: tm('money.aiDraft.photo'), press: photograph, disabled: false }
      : {
          photo: false,
          label: tm(move.ask.asking ? 'money.move.ask' : 'money.move.save'),
          press: move.submit,
          disabled: move.missing !== null || move.blocked,
        },
    busy: move.runner.busy,
  };
}
