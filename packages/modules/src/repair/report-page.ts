// What the page behind a store's counter sign asks a customer who got no slip, and how it says it
// (product-scope.md, "Servisan staff did not record"): which phone and what was done, when and for
// how much, and who they are. Platform-free and in the current language, so the page only lays it
// out. The web page loads this entry and not the whole module.
import {
  MAX_BOOKING_DEVICE,
  MAX_REPORT_PAID,
  MAX_REPORT_PROBLEM,
  type PublicReport,
  type ReportRefusal,
  type ReportWhen,
} from '@bolusi/schemas';

import { pageProblemLabel, type PageProblem } from './booking-page.js';
import { normalizePhone, phoneInvalid } from './contact.js';
import { tn } from './i18n.js';

export { REPORT_WHEN } from '@bolusi/schemas';
export { PAGE_PROBLEMS, pageProblemLabel, type PageProblem } from './booking-page.js';
export { registerRepairCatalog, tn } from './i18n.js';

export const REPORT_PAGE_STEPS = ['repair', 'paid', 'who'] as const;
export type ReportPageStep = (typeof REPORT_PAGE_STEPS)[number];

export interface ReportPageDraft {
  readonly device: string;
  readonly problems: readonly PageProblem[];
  readonly note: string;
  readonly when: ReportWhen | null;
  /** The digits typed; empty when they do not remember. */
  readonly paid: string;
  readonly phone: string;
  /** A JPEG as base64. */
  readonly photo: string | null;
}

export const EMPTY_REPORT_PAGE: ReportPageDraft = {
  device: '',
  problems: [],
  note: '',
  when: null,
  paid: '',
  phone: '',
  photo: null,
};

export type ReportPageField = 'device' | 'problems' | 'note' | 'when' | 'paid' | 'phone';

/** What `step` still needs, by field, each in the words to show there. */
export function reportPageProblems(
  draft: ReportPageDraft,
  step: ReportPageStep,
): Partial<Record<ReportPageField, string>> {
  const missing = (field: ReportPageField, absent: boolean) =>
    absent ? { [field]: tn(`repair.reportPage.missing.${field}`) } : {};
  switch (step) {
    case 'repair':
      return {
        ...missing('device', draft.device.trim() === ''),
        ...missing('problems', draft.problems.length === 0),
        ...missing('note', draft.problems.includes('other') && draft.note.trim() === ''),
      };
    case 'paid':
      return {
        ...missing('when', draft.when === null),
        ...missing('paid', Number(draft.paid) > MAX_REPORT_PAID),
      };
    case 'who':
      return missing('phone', normalizePhone(draft.phone) === null || phoneInvalid(draft.phone));
  }
}

/** What is sent, once every step has what it needs; null before. */
export function reportPageRequest(draft: ReportPageDraft): Omit<PublicReport, 'key'> | null {
  if (REPORT_PAGE_STEPS.some((step) => Object.keys(reportPageProblems(draft, step)).length > 0)) {
    return null;
  }
  // "Lainnya" says nothing itself: what they wrote does.
  const picked = draft.problems.filter((problem) => problem !== 'other').map(pageProblemLabel);
  return {
    device: draft.device.trim().slice(0, MAX_BOOKING_DEVICE),
    problem: [...picked, ...(draft.problems.includes('other') ? [draft.note.trim()] : [])]
      .join(', ')
      .slice(0, MAX_REPORT_PROBLEM),
    when: draft.when!,
    paid: draft.paid === '' ? null : Number(draft.paid),
    phone: draft.phone.trim(),
    photo: draft.photo,
  };
}

export function reportWhenLabel(when: ReportWhen): string {
  return tn(`repair.reportPage.when.${when}`);
}

export function reportPageRefusal(reason: ReportRefusal): string {
  return tn(`repair.reportPage.refused.${reason}`);
}
