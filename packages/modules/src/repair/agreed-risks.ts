// What a customer agreed to before their phone is opened (product-scope.md, "Risks the customer
// agrees to"): the risks told to them, and whether the data on the phone may be erased. The latest
// answer on a servisan stands; its history keeps every one.
import { formatDayTime } from '@bolusi/i18n';
import { z } from 'zod';

import { REPAIR_OP } from './constants.js';
import { tn, type RepairKey } from './i18n.js';
import type { TicketDetailRow } from './queries.js';

/** The risks told most often, offered to tap; any other is typed. */
export const RISKS = ['dead', 'screen', 'water', 'biometrics'] as const;
export type Risk = (typeof RISKS)[number];

export const RISK_KEY: Readonly<Record<Risk, RepairKey>> = {
  dead: 'repair.risks.item.dead',
  screen: 'repair.risks.item.screen',
  water: 'repair.risks.item.water',
  biometrics: 'repair.risks.item.biometrics',
};

/** Longest typed risk, in characters. */
export const MAX_OTHER_RISK = 300;

export const zAgreedRisks = z
  .object({
    risks: z
      .array(z.enum(RISKS))
      .max(RISKS.length)
      .refine((risks) => new Set(risks).size === risks.length, {
        message: 'a risk is named twice',
      }),
    /** A risk in their own words; '' for none. */
    other: z.string().trim().max(MAX_OTHER_RISK),
    /** Whether the phone's data may be erased; null when the customer was not asked. */
    dataErase: z.boolean().nullable(),
  })
  .strict();
export type AgreedRisks = z.output<typeof zAgreedRisks>;

export const NO_RISKS: AgreedRisks = { risks: [], other: '', dataErase: null };

export function hasRisks(agreed: AgreedRisks): boolean {
  return agreed.risks.length > 0 || agreed.other.trim() !== '' || agreed.dataErase !== null;
}

/** As recorded, in the order offered, so the same answer reads and compares the same. */
export function sortedRisks(agreed: AgreedRisks): AgreedRisks {
  return {
    risks: RISKS.filter((risk) => agreed.risks.includes(risk)),
    other: agreed.other.trim(),
    dataErase: agreed.dataErase,
  };
}

export function sameRisks(a: AgreedRisks, b: AgreedRisks): boolean {
  return JSON.stringify(sortedRisks(a)) === JSON.stringify(sortedRisks(b));
}

/** The risks as they are read: "Layar bisa pecah". */
export function riskLabels(agreed: AgreedRisks): string[] {
  const own = agreed.other.trim();
  return [...agreed.risks.map((risk) => tn(RISK_KEY[risk])), ...(own === '' ? [] : [own])];
}

/** "Data jangan dihapus", or null when the customer was not asked. */
export function dataEraseLabel(agreed: AgreedRisks): string | null {
  if (agreed.dataErase === null) return null;
  return tn(agreed.dataErase ? 'repair.risks.dataYes' : 'repair.risks.dataNo');
}

/** All of it in one line, the data first: whoever repairs the phone must not miss that. */
export function risksText(agreed: AgreedRisks): string {
  return saidRisks(agreed).join(', ');
}

/** The same, a line each. */
export function risksLines(agreed: AgreedRisks): string {
  return saidRisks(agreed).join('\n');
}

function saidRisks(agreed: AgreedRisks): string[] {
  return [dataEraseLabel(agreed), ...riskLabels(agreed)].filter((part) => part !== null);
}

export interface StandingRisks extends AgreedRisks {
  /** Who wrote it down, and when. */
  readonly by: string | null;
  readonly at: number;
}

/** What the customer agreed to, as it stands now; null when nothing is recorded. */
export function agreedRisks(ticket: Pick<TicketDetailRow, 'events'>): StandingRisks | null {
  const event = ticket.events.filter(({ kind }) => kind === REPAIR_OP.risksAgreed).at(-1);
  if (event === undefined) return null;
  const agreed = zAgreedRisks.safeParse(event.detail['agreed']);
  if (!agreed.success || !hasRisks(agreed.data)) return null;
  return { ...agreed.data, by: event.actorName, at: event.at };
}

/** "Siti Rahayu · Hari ini 14.00", under what was agreed. */
export function risksMeta({ by, at }: Pick<StandingRisks, 'by' | 'at'>): string {
  return [by, formatDayTime(at)].filter((part) => part !== null).join(' · ');
}
