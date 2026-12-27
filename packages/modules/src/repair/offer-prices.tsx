// Offering a customer two or three prices to pick from, and recording which one they picked, the
// same on the phone and the PC. A repair done in part grades fills in the store's own list prices, a
// grade to a row; any other names each price. Each app only draws the form.
import { formatMoney } from '@bolusi/i18n';
import { useState } from 'react';

import { useActionRunner } from '../screen-kit/index.js';

import { PRICE_CHOICES_MAX, PRICE_CHOICES_MIN } from './constants.js';
import { gradeQuestions } from './flows.js';
import { tn } from './i18n.js';
import {
  storeIntakeOptions,
  type IntakeOptionSettings,
  type RecordedRepairType,
} from './intake-options.js';
import { optionLabel, repairTypeLabel } from './labels.js';
import { listedRow } from './listed-quote.js';
import type { PriceRow } from './price-rows.js';
import type { QuoteLineRow } from './queries.js';
import { useRepairQuery, useRepairRuntime } from './runtime.js';
import { useSmallPriceCheck } from './small-price-check.js';

/** How long a price's name may be, as the servisan records it. */
const MAX_CHOICE_NAME = 200;

const repairNames = (types: readonly RecordedRepairType[]): string =>
  types.map((type) => repairTypeLabel({ ...type, grade: null })).join(' + ');

/** A grade the repair is done with: its name on the form, and what the customer reads. */
export interface GradeOffer {
  readonly grade: string;
  readonly label: string;
  readonly description: string;
  /** What the store's list asks for the whole servisan at this grade; null where it has no price. */
  readonly listed: number | null;
}

/**
 * The grades the first graded repair on a servisan can be offered at, in the store's order; empty
 * when none is graded, or in one grade only. The servisan's other repairs are in every price.
 */
export function gradeOffers(
  types: readonly RecordedRepairType[],
  settings: IntakeOptionSettings,
  prices: readonly PriceRow[],
): {
  readonly item: string;
  readonly title: string;
  /** The other repairs every price takes in, by name; empty for none. */
  readonly others: string;
  readonly grades: GradeOffer[];
} | null {
  const offered = storeIntakeOptions(settings);
  const question = gradeQuestions(
    types.map((type) => type.item),
    offered.repairTypes,
    offered.grades,
  )[0];
  if (question === undefined || question.choices.length < PRICE_CHOICES_MIN) return null;
  const item = question.type.id;
  const grades = question.choices.map((choice) => {
    const graded = types.map((type) =>
      type.item === item ? { ...type, grade: { item: choice.id, label: choice.label } } : type,
    );
    const rows = graded.map((type) => listedRow(prices, type.item, type.grade?.item ?? null));
    const own = repairTypeLabel(graded.find((type) => type.item === item)!);
    const together = graded.map(repairTypeLabel).join(' + ');
    return {
      grade: choice.id,
      // Beside other repairs, it names the one whose part it is.
      label: types.length > 1 ? own : optionLabel('grades', choice),
      description: together.length > MAX_CHOICE_NAME ? own : together,
      listed: rows.every((row) => row !== null)
        ? rows.reduce((sum, row) => sum + row!.amount, 0)
        : null,
    };
  });
  return {
    item,
    title: repairNames(types),
    others: repairNames(types.filter((type) => type.item !== item)),
    grades,
  };
}

interface ChoiceField {
  readonly key: string;
  /** The grade's name beside its price; null where the name is typed. */
  readonly label: string | null;
  readonly name: string;
  readonly amount: number | null;
}

export function useOfferPrices(ticketId: string, onDone: () => void) {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  const [names, setNames] = useState<Readonly<Record<string, string>>>({});
  const [amounts, setAmounts] = useState<Readonly<Record<string, number | null>>>({});
  const loaded = useRepairQuery(async (rt) => {
    const ticket = (await rt.query('getTicket', { ticketId })).rows[0];
    const settings = (await rt.query('intakeOptionSettings', {})).rows[0];
    if (ticket === undefined || settings === undefined) return null;
    const prices = await rt.query('pricesForModels', {
      models: [{ brand: ticket.deviceBrand, model: ticket.deviceModel }],
    });
    return gradeOffers(ticket.repairTypes, settings, prices.rows);
  }, `offerPrices:${ticketId}`);
  const graded = loaded.status === 'ready' ? loaded.data : null;
  // The list fills in as many grades as may be offered; the rest wait empty.
  const filled = (graded?.grades ?? [])
    .filter((one) => one.listed !== null)
    .slice(0, PRICE_CHOICES_MAX);
  const fields: ChoiceField[] =
    graded !== null
      ? graded.grades.map((one) => ({
          key: one.grade,
          label: one.label,
          name: one.description,
          // Emptied by hand, it stays empty.
          amount:
            one.grade in amounts ? amounts[one.grade]! : filled.includes(one) ? one.listed : null,
        }))
      : Array.from({ length: PRICE_CHOICES_MAX }, (_, i) => String(i + 1)).map((key) => ({
          key,
          label: null,
          name: names[key] ?? '',
          amount: amounts[key] ?? null,
        }));
  const offered = fields.filter((row) => (row.amount ?? 0) > 0 && row.name.trim() !== '');
  // A name with no price, or a price with no name, is half a choice.
  const half =
    graded === null && fields.some((row) => (row.name.trim() !== '') !== (row.amount ?? 0) > 0);
  const complete =
    loaded.status === 'ready' &&
    !half &&
    offered.length >= PRICE_CHOICES_MIN &&
    offered.length <= PRICE_CHOICES_MAX;
  const small = useSmallPriceCheck<undefined>(fields.map((row) => row.amount));

  const submit = (): void => {
    if (!complete || !small.passes(undefined)) return;
    void runner
      .run(() =>
        runtime.run('offerPriceChoices', {
          ticketId,
          choices: offered.map((row) => ({
            description: row.name.trim(),
            amount: row.amount!,
            repairType: graded === null ? null : { item: graded.item, grade: row.key },
          })),
        }),
      )
      .then((result) => {
        if (result !== undefined) onDone();
      });
  };

  return {
    runner,
    loading: loaded.status === 'loading',
    /** The repairs every price is for: "Ganti layar"; null where each price is named by hand. */
    title: graded?.title ?? null,
    /** What to fill in, and which other repairs each price takes in. */
    help:
      graded === null || graded.others === ''
        ? tn('repair.price.choicesHint')
        : tn('repair.price.choicesHintAll', { others: graded.others }),
    fields,
    setName: (key: string, text: string) => setNames((all) => ({ ...all, [key]: text })),
    setAmount: (key: string, amount: number | null) =>
      setAmounts((all) => ({ ...all, [key]: amount })),
    dirty: Object.keys(names).length > 0 || Object.keys(amounts).length > 0,
    complete,
    hint: complete
      ? null
      : half
        ? tn('repair.hint.choicesHalf')
        : offered.length > PRICE_CHOICES_MAX
          ? tn('repair.hint.choicesMost')
          : tn('repair.hint.choicesTwo'),
    small: small.question(submit),
    submit,
  };
}

/** The customer picks one of the prices offered, or none of them. */
export function useDecideChoice(
  facts: {
    readonly ticketId: string;
    readonly choices: readonly QuoteLineRow[];
    /** The agreed total now, which the picked price is added to. */
    readonly total: number;
  },
  /** Told what was recorded, for the servisan's page to say. */
  onDone: (said: string) => void,
) {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  const { ticketId, choices, total } = facts;
  const [pickedId, setPicked] = useState<string | null>(null);
  const [refusing, setRefusing] = useState(false);
  const picked = choices.find((choice) => choice.id === pickedId) ?? null;
  const run = (
    command: 'applyProposal' | 'declineProposal',
    lineId: string,
    said: string,
  ): void => {
    void runner
      .run(() =>
        runtime.run(command, {
          ticketId,
          lineId,
          note: '',
          ...(command === 'applyProposal' ? { customerAgreed: true } : {}),
        }),
      )
      .then((result) => {
        if (result !== undefined) onDone(said);
      });
  };
  return {
    runner,
    options: choices.map((choice) => ({
      id: choice.id,
      // Each repair on a line of its own, so what differs stands out.
      label: choice.description.split(' + ').join('\n'),
      amount: formatMoney(choice.amount),
    })),
    pickedId: picked?.id ?? null,
    pick: setPicked,
    /** What the customer pays with it, where the servisan was given another price since. */
    totalLine:
      picked === null || total === 0
        ? null
        : tn('repair.price.newTotal', {
            from: formatMoney(total),
            to: formatMoney(total + picked.amount),
          }),
    hint: picked === null ? tn('repair.hint.choicesPick') : null,
    agree: () => {
      if (picked === null) return;
      const amount = formatMoney(total + picked.amount);
      run('applyProposal', picked.id, tn('repair.done.choicePicked', { amount }));
    },
    /** The whole offer goes, so refusing it is asked once more. */
    refusing,
    askRefuse: () => setRefusing(true),
    keep: () => setRefusing(false),
    /** One no is a no to them all. */
    declineAll: () => {
      const [first] = choices;
      if (first !== undefined) {
        run('declineProposal', first.id, tn('repair.done.choicesDeclined'));
      }
    },
  };
}
