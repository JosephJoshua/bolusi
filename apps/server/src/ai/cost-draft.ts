// A store cost filled in by Tanya AI (docs/ai.md, "Drafted actions"): the Kas form as the person
// asked for it, saved only when they press its own button.
import { AI_DRAFT_MAX_RP, CostDraft } from '@bolusi/schemas';

/** The cost as the Kas form takes it; null when it does not fit. */
export function draftedCost(
  asked: {
    readonly amountRp?: number | undefined;
    readonly reason: string;
    readonly categoryId?: string | undefined;
  },
  categories: readonly { readonly id: string; readonly name: string }[],
): CostDraft | null {
  const { amountRp } = asked;
  // Only a category the business has; any other is left for the person to pick.
  const category = categories.find((one) => one.id === asked.categoryId) ?? null;
  const draft = CostDraft.safeParse({
    kind: 'money.cost',
    amountRp:
      amountRp !== undefined && amountRp > 0 && amountRp <= AI_DRAFT_MAX_RP ? amountRp : null,
    reason: asked.reason.trim().slice(0, 200),
    categoryId: category?.id ?? null,
    categoryName: category?.name ?? null,
  });
  return draft.success ? draft.data : null;
}
