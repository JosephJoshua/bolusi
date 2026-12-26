// A new servisan Tanya AI filled in: shown in the chat, then finished on the intake form, where its
// photos and condition checks are taken. The servisan is opened under the draft's own id, so it
// becomes one servisan however often the conversation is opened again.
import { DomainError } from '@bolusi/core';
import { formatMoney, joinFactsWhole } from '@bolusi/i18n';
import { useState } from 'react';

import { draftEndSaid, type DraftStanding } from '../screen-kit/draft.js';

import { emptyIntakeDraft, phoneText, ticketStatus, type IntakeDraft } from './flows.js';
import { tn } from './i18n.js';
import { gradeChoices, storeIntakeOptions, type IntakeOptionLists } from './intake-options.js';
import { pickedRepairs } from './intake-prices.js';
import type { TicketDetailRow } from './queries.js';
import { useRepairQuery, useRepairRuntime } from './runtime.js';

/** What the person told of a new servisan; a text not told is empty. */
export interface ToldIntake {
  readonly customerName: string;
  readonly customerPhone: string;
  readonly brand: string;
  readonly model: string;
  readonly color: string;
  readonly complaint: string;
  readonly repairs: readonly {
    readonly typeId: string;
    readonly name: string;
    readonly gradeId: string | null;
    readonly gradeName: string | null;
  }[];
  /** The whole price agreed with the customer, and what they pay up front. */
  readonly priceRp: number | null;
  readonly downPaymentRp: number | null;
}

/** The servisan as the answer drafted it. */
export interface NewServisanInput extends DraftStanding, ToldIntake {}

/**
 * The intake form filled with what was told, saved under `ticketId`. A repair or grade the store no
 * longer offers is left out. A told price is the servisan's one line until the price list is read on
 * the form (`withListedLines`).
 */
export function toldIntakeDraft(
  told: ToldIntake,
  from: { readonly ticketId: string; readonly turnId: string | null },
  options: Pick<IntakeOptionLists, 'repairTypes' | 'grades'>,
): IntakeDraft {
  const empty = emptyIntakeDraft();
  const kept = told.repairs.flatMap(({ typeId, gradeId }) => {
    const type = options.repairTypes.find((one) => one.id === typeId);
    if (type === undefined) return [];
    const graded = gradeChoices(type, options.grades).some((grade) => grade.id === gradeId);
    return [{ typeId, gradeId: graded ? gradeId : null }];
  });
  const repairTypes = kept.map((one) => one.typeId);
  const grades = Object.fromEntries(
    kept.flatMap((one) => (one.gradeId === null ? [] : [[one.typeId, one.gradeId] as const])),
  );
  const picked = pickedRepairs({ repairTypes, grades, claimOf: null }, options);
  return {
    ...empty,
    ticketId: from.ticketId,
    aiTurnId: from.turnId,
    customer: { kind: 'new', name: told.customerName, phone: phoneText(told.customerPhone) },
    device: { ...empty.device, brand: told.brand, model: told.model, color: told.color },
    complaint: told.complaint,
    repairTypes,
    grades,
    lines:
      told.priceRp === null
        ? []
        : [
            {
              kind: 'labour',
              description: picked.map((one) => one.title).join(', ') || told.complaint,
              amount: told.priceRp,
              told: true,
            },
          ],
    toldPrice: told.priceRp,
    downPayment: told.downPaymentRp === null ? '' : String(told.downPaymentRp),
  };
}

export interface NewServisanCardProps {
  readonly draft: NewServisanInput;
  /** Opens the intake form filled with it. */
  readonly onOpenForm: (intake: IntakeDraft) => void;
  /** Opens the servisan it became, or the one it corrects. */
  readonly onOpenTicket: (ticketId: string) => void;
}

/** How the card stands, and what its button does. */
export type NewServisanCardState =
  | { readonly kind: 'reading' }
  | { readonly kind: 'open'; readonly press: () => void }
  /** It is a servisan already, or corrects one that is: `said`, with the way there. */
  | {
      readonly kind: 'saved';
      readonly said: string;
      readonly tone: 'success' | 'muted';
      readonly press: () => void;
    }
  | { readonly kind: 'earlier'; readonly said: string; readonly press: () => void }
  | { readonly kind: 'closed'; readonly said: string; readonly tone: 'muted' | 'warning' };

export function useNewServisanCard({
  draft,
  onOpenForm,
  onOpenTicket,
}: NewServisanCardProps): NewServisanCardState {
  const { turnId } = draft;
  const [own] = useState(useRepairRuntime().newId);
  const ticketId = turnId ?? own;
  const replaces = draft.replaces ?? [];
  const read = useRepairQuery(
    async (rt) => {
      const ticket = async (id: string): Promise<TicketDetailRow | null> => {
        try {
          return (await rt.query('getTicket', { ticketId: id })).rows[0] ?? null;
        } catch (error: unknown) {
          // Not saved, or not synced to this device: a servisan that is not there is refused.
          if (error instanceof DomainError && error.code === 'ENTITY_NOT_FOUND') return null;
          throw error;
        }
      };
      const [saved, settings, ...earlier] = await Promise.all([
        ticket(ticketId),
        rt.query('intakeOptionSettings', {}),
        ...replaces.map(ticket),
      ]);
      return {
        saved,
        options: storeIntakeOptions(settings.rows[0]!),
        earlier: earlier.find((one) => one !== null && ticketStatus(one) !== 'cancelled') ?? null,
      };
    },
    `newServisan:${[ticketId, ...replaces].join(',')}`,
  );
  if (read.status === 'loading') return { kind: 'reading' };
  const data = read.status === 'ready' ? read.data : null;
  const saved = data?.saved ?? null;
  if (saved !== null) {
    return {
      kind: 'saved',
      said: tn(
        ticketStatus(saved) === 'cancelled' ? 'repair.aiIntake.cancelled' : 'repair.aiIntake.saved',
        { number: saved.ticketNumber },
      ),
      tone: ticketStatus(saved) === 'cancelled' ? 'muted' : 'success',
      press: () => onOpenTicket(saved.id),
    };
  }
  if (draft.corrected !== undefined) {
    return {
      kind: 'closed',
      said: draftEndSaid(draft.corrected, tn('repair.aiIntake.corrected')),
      tone: 'muted',
    };
  }
  if (draft.elsewhere === true) {
    const said = tn('repair.aiIntake.elsewhere', { store: draft.store?.name ?? '' });
    return { kind: 'closed', said, tone: 'warning' };
  }
  if (data === null) {
    return { kind: 'closed', said: tn('repair.aiIntake.unreadable'), tone: 'warning' };
  }
  const { earlier } = data;
  if (earlier !== null) {
    return {
      kind: 'earlier',
      said: tn('repair.aiIntake.earlier', { number: earlier.ticketNumber }),
      press: () => onOpenTicket(earlier.id),
    };
  }
  return {
    kind: 'open',
    press: () => onOpenForm(toldIntakeDraft(draft, { ticketId, turnId }, data.options)),
  };
}

/** What the card says: the phone, or else the customer, then what else was told, a line each. */
export function newServisanText(draft: ToldIntake): {
  readonly headline: string;
  readonly lines: readonly string[];
} {
  const device = `${draft.brand} ${draft.model}`.trim();
  const customer = joinFactsWhole(
    [draft.customerName, draft.customerPhone].filter((one) => one !== ''),
  );
  const repairs = draft.repairs
    .map(({ name, gradeName }) =>
      gradeName === null ? name : tn('repair.repairType.withGrade', { name, grade: gradeName }),
    )
    .join(', ');
  const money = joinFactsWhole([
    ...(draft.priceRp === null
      ? []
      : [tn('repair.aiIntake.price', { amount: formatMoney(draft.priceRp) })]),
    ...(draft.downPaymentRp === null
      ? []
      : [tn('repair.aiIntake.downPayment', { amount: formatMoney(draft.downPaymentRp) })]),
  ]);
  const phone = joinFactsWhole([device, draft.color].filter((one) => one !== ''));
  const [headline = tn('repair.aiIntake.noPhone'), ...rest] = [phone, customer].filter(
    (one) => one !== '',
  );
  return {
    headline,
    lines: [...rest, draft.complaint, repairs, money].filter((line) => line !== ''),
  };
}
