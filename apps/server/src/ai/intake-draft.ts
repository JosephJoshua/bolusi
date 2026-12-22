// A new servisan filled in by Tanya AI (docs/ai.md, "Drafted actions"): who the customer is, their
// phone, what is wrong and what it is to be repaired with, as the person told it. It is saved only
// from the intake form, which the device opens filled in: the photos and condition checks an intake
// needs are taken there, and the form's own rules judge the price and the DP.
import type { TenantDb } from '@bolusi/db-server';
import {
  gradeChoices,
  readIntakeOptionSettings,
  storeIntakeOptions,
  type IntakeOption,
} from '@bolusi/modules/repair';
import { AI_DRAFT_MAX_RP, AI_INTAKE_DRAFT_MAX_REPAIRS, NewServisanDraft } from '@bolusi/schemas';

import { builtInName } from './records.js';

/** A repair this store offers, with the part grades it is done in. */
export interface OfferedRepair {
  readonly id: string;
  readonly name: string;
  readonly grades: readonly { readonly id: string; readonly name: string }[];
}

const nameOf = (option: IntakeOption): string => option.label ?? builtInName(option.id);

/** The repairs a store's intake offers, to name in the prompt; every one with no store. */
export async function offeredRepairs(
  db: TenantDb,
  tenantId: string,
  storeId: string | null,
): Promise<readonly OfferedRepair[]> {
  const offered = storeIntakeOptions(await readIntakeOptionSettings(db, tenantId, storeId));
  return offered.repairTypes.map((type) => ({
    id: type.id,
    name: nameOf(type),
    grades: gradeChoices(type, offered.grades).map((one) => ({ id: one.id, name: nameOf(one) })),
  }));
}

export interface AskedIntake {
  readonly customer?: string | undefined;
  readonly phone?: string | undefined;
  readonly brand?: string | undefined;
  readonly model?: string | undefined;
  readonly color?: string | undefined;
  readonly complaint?: string | undefined;
  readonly repairs?:
    readonly { readonly typeId: string; readonly gradeId?: string | undefined }[] | undefined;
  readonly priceRp?: number | undefined;
  readonly downPaymentRp?: number | undefined;
}

const said = (text: string | undefined, most: number): string =>
  (text ?? '').trim().replace(/\s+/g, ' ').slice(0, most);

const rupiah = (amount: number | undefined): number | null =>
  amount !== undefined && amount > 0 && amount <= AI_DRAFT_MAX_RP ? amount : null;

/**
 * The intake as its form takes it; null when neither a phone, a complaint nor a customer was told.
 * Only a repair and a grade the store offers are filled in: any other is left for the counter.
 */
export function draftedIntake(
  asked: AskedIntake,
  offered: readonly OfferedRepair[],
): NewServisanDraft | null {
  const picked = new Map<string, NewServisanDraft['repairs'][number]>();
  for (const { typeId, gradeId } of asked.repairs ?? []) {
    const type = offered.find((one) => one.id === typeId);
    if (type === undefined || picked.size === AI_INTAKE_DRAFT_MAX_REPAIRS) continue;
    const grade = type.grades.find((one) => one.id === gradeId) ?? null;
    picked.set(type.id, {
      typeId: type.id,
      name: type.name,
      gradeId: grade?.id ?? null,
      gradeName: grade?.name ?? null,
    });
  }
  const brand = said(asked.brand, 100);
  const model = said(asked.model, 100);
  // "Oppo A57" of the brand Oppo is the A57: the form names the brand before it.
  const branded = brand !== '' && model.toLowerCase().startsWith(`${brand.toLowerCase()} `);
  const draft = NewServisanDraft.parse({
    kind: 'repair.intake',
    customerName: said(asked.customer, 200),
    customerPhone: said(asked.phone, 40),
    brand,
    model: branded ? model.slice(brand.length + 1) : model,
    color: said(asked.color, 100),
    complaint: said(asked.complaint, 600),
    repairs: [...picked.values()],
    priceRp: rupiah(asked.priceRp),
    downPaymentRp: rupiah(asked.downPaymentRp),
  } satisfies NewServisanDraft);
  const told = [draft.customerName, draft.brand, draft.model, draft.complaint].join('');
  return told === '' && draft.repairs.length === 0 ? null : draft;
}
