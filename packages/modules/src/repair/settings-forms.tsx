// The owner's small repair settings forms (cancellation fees, customer reminders and when an
// uncollected phone is flagged, what the slips print), shared by the phone screens and the PC's
// Settings pages: what was typed, whether it differs from what is saved, following a save from
// another device, and the save itself. The screens only draw the fields.
import { useEffect, useRef, useState } from 'react';

import { formatMoney } from '@bolusi/i18n';

import { type ActionRunner, useActionRunner, useDoneNote } from '../screen-kit/index.js';
import {
  MAX_MESSAGE_LIMIT,
  MIN_MESSAGE_LIMIT,
  parseLateDays,
  parseUncollectedDays,
} from './constants.js';
import { rebaseForm } from '../screen-kit/form-rebase.js';
import { tn } from './i18n.js';
import { reminderProblemKey } from './labels.js';
import {
  printSettingsForm,
  printSettingsInput,
  samePrintSettingsField,
  samePrintSettingsForm,
  slipPhoneInvalid,
  type PrintSettingsForm,
} from './print-settings-form.js';
import { saysUncollectedDays, storeIntakeTerms } from './slip-terms.js';
import type { CancelFees, PrintSettings, StoreMessages } from './queries.js';
import {
  parseReminderDraft,
  reminderDraft,
  sameReminderDraft,
  sameReminderSettings,
  type ReminderDraft,
  type ReminderDraftProblem,
  type ReminderSettings,
} from './reminders.js';
import { useRepairRuntime } from './runtime.js';

/**
 * Runs `onChange` when the live read brings new saved settings (another device's save, or this
 * form's own coming back), so an open form follows them: see `rebaseForm`.
 */
export function useFollowSaved<T>(saved: T, onChange: (next: T) => void): void {
  const seen = useRef(saved);
  const latest = useRef(onChange);
  latest.current = onChange;
  useEffect(() => {
    if (seen.current === saved) return;
    seen.current = saved;
    latest.current(saved);
  }, [saved]);
}

/** What every settings form gives its screen besides its own fields. */
interface SettingsFormBase {
  readonly runner: ActionRunner;
  readonly dirty: boolean;
  /** What the last save did, until the next edit. */
  readonly notice: string | null;
  readonly clearNotice: () => void;
  /** Back to what is saved. */
  readonly discard: () => void;
  /** Saves the changes; with nothing changed it runs `onUnchanged` instead (the phone closes). */
  readonly save: (onUnchanged?: () => void) => void;
}

export type CancelFeesFields = { readonly [K in keyof CancelFees]: number | null };

export interface CancelFeesFormState extends SettingsFormBase {
  readonly fees: CancelFeesFields;
  readonly setFee: (key: keyof CancelFees, value: number | null) => void;
  /** Every fee is filled in. */
  readonly complete: boolean;
  /** A save was tried with a fee left empty. */
  readonly attempted: boolean;
}

export function useCancelFeesForm(saved: CancelFees): CancelFeesFormState {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  const [baseline, setBaseline] = useState<CancelFees>(saved);
  const [fees, setFees] = useState<CancelFeesFields>(saved);
  const [attempted, setAttempted] = useState(false);
  const { note: notice, say: setNotice } = useDoneNote();
  const dirty =
    fees.beforeWork !== baseline.beforeWork ||
    fees.afterWork !== baseline.afterWork ||
    fees.unrepairable !== baseline.unrepairable;
  useFollowSaved(saved, (next) => {
    setFees((current) => rebaseForm<CancelFeesFields>(current, baseline, next));
    setBaseline(next);
  });

  const save = (onUnchanged?: () => void): void => {
    if (runner.busy) return;
    if (!dirty) {
      onUnchanged?.();
      return;
    }
    const { beforeWork, afterWork, unrepairable } = fees;
    if (beforeWork === null || afterWork === null || unrepairable === null) {
      setAttempted(true);
      return;
    }
    void runner
      .run(() => runtime.run('setCancelFees', { beforeWork, afterWork, unrepairable }))
      .then((result) => {
        if (result === undefined) return;
        setBaseline(result);
        setFees(result);
        setAttempted(false);
        setNotice(tn('repair.fees.saved'));
      });
  };

  return {
    runner,
    fees,
    setFee: (key, value) => {
      setNotice(null);
      setFees((current) => ({ ...current, [key]: value }));
    },
    complete: fees.beforeWork !== null && fees.afterWork !== null && fees.unrepairable !== null,
    attempted,
    dirty,
    notice,
    clearNotice: () => setNotice(null),
    discard: () => {
      setAttempted(false);
      setFees(baseline);
    },
    save,
  };
}

export interface RemindersFormState extends SettingsFormBase {
  /** The late limit as typed: digits only, at most two. */
  readonly lateText: string;
  readonly setLateText: (typed: string) => void;
  /** Why the late limit cannot be saved, once a save was tried. */
  readonly lateError: string | undefined;
  /** The not-collected days as typed: digits only, at most three. */
  readonly daysText: string;
  readonly setDaysText: (typed: string) => void;
  /** The typed not-collected days when they are a valid limit. */
  readonly days: number | null;
  /** Why the not-collected days cannot be saved, once a save was tried. */
  readonly daysError: string | undefined;
  /** The reminder days, the review days and the review link as typed. */
  readonly draft: ReminderDraft;
  /** Changes one reminder box, keeping digits only. */
  readonly setPickupDay: (index: number, typed: string) => void;
  readonly setReviewDays: (typed: string) => void;
  readonly setReviewLink: (typed: string) => void;
  /** Why a reminder field cannot be saved, once a save was tried. */
  readonly errorAt: (field: ReminderDraftProblem['field'], index?: number) => string | undefined;
}

const digits = (typed: string, max: number): string => typed.replace(/\D/g, '').slice(0, max);

/**
 * "Batas waktu": when unfinished work is late, when a waiting phone's customer is
 * reminded, when it is flagged as not collected, and the review ask after pickup. One save sends
 * each changed setting.
 */
export function useRemindersForm(
  savedDays: number,
  savedReminders: ReminderSettings,
  savedLate: number,
): RemindersFormState {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  const [baseline, setBaseline] = useState({
    days: savedDays,
    reminders: savedReminders,
    late: savedLate,
  });
  const [daysText, setDaysTextState] = useState(String(savedDays));
  const [lateText, setLateTextState] = useState(String(savedLate));
  const [draft, setDraft] = useState<ReminderDraft>(() => reminderDraft(savedReminders));
  const [attempted, setAttempted] = useState(false);
  const { note: notice, say: setNotice } = useDoneNote();
  const days = parseUncollectedDays(daysText);
  const late = parseLateDays(lateText);
  const parsed = parseReminderDraft(draft);
  const problem = 'problem' in parsed ? parsed.problem : null;
  const settings = 'settings' in parsed ? parsed.settings : null;
  const daysChanged = daysText !== String(baseline.days);
  const lateChanged = lateText !== String(baseline.late);
  const remindersChanged =
    settings === null
      ? !sameReminderDraft(draft, reminderDraft(baseline.reminders))
      : !sameReminderSettings(settings, baseline.reminders);
  const dirty = daysChanged || remindersChanged || lateChanged;
  useFollowSaved(savedDays, (next) => {
    if (!daysChanged) setDaysTextState(String(next));
    setBaseline((current) => ({ ...current, days: next }));
  });
  useFollowSaved(savedLate, (next) => {
    if (!lateChanged) setLateTextState(String(next));
    setBaseline((current) => ({ ...current, late: next }));
  });
  useFollowSaved(savedReminders, (next) => {
    if (!remindersChanged) setDraft(reminderDraft(next));
    setBaseline((current) => ({ ...current, reminders: next }));
  });

  const edit = (patch: Partial<ReminderDraft>): void => {
    setNotice(null);
    setDraft((current) => ({ ...current, ...patch }));
  };

  const save = (onUnchanged?: () => void): void => {
    if (runner.busy) return;
    if (!dirty) {
      onUnchanged?.();
      return;
    }
    if (days === null || settings === null || late === null) {
      setAttempted(true);
      return;
    }
    void runner
      .run(async () => {
        if (lateChanged) {
          await runtime.run('setLateDays', { days: late });
          setBaseline((current) => ({ ...current, late }));
        }
        if (daysChanged) {
          await runtime.run('setUncollectedDays', { days });
          // Saved even if the reminders below are refused, so a retry does not send it again.
          setBaseline((current) => ({ ...current, days }));
        }
        if (remindersChanged) {
          await runtime.run('setReminderSettings', {
            pickupDays: [...settings.pickupDays],
            reviewDays: settings.reviewDays,
            reviewLink: settings.reviewLink,
          });
        }
        return true;
      })
      .then((result) => {
        if (result === undefined) return;
        setBaseline({ days, reminders: settings, late });
        setDaysTextState(String(days));
        setLateTextState(String(late));
        setDraft(reminderDraft(settings));
        setAttempted(false);
        setNotice(tn('repair.reminders.saved'));
      });
  };

  const shown = attempted ? problem : null;
  return {
    runner,
    lateText,
    setLateText: (typed) => {
      setNotice(null);
      setLateTextState(digits(typed, 2));
    },
    lateError: attempted && late === null ? tn('repair.late.hint') : undefined,
    daysText,
    setDaysText: (typed) => {
      setNotice(null);
      setDaysTextState(digits(typed, 3));
    },
    days,
    daysError: attempted && days === null ? tn('repair.uncollected.hint') : undefined,
    draft,
    setPickupDay: (index, typed) =>
      edit({
        pickupDays: draft.pickupDays.map((day, i) => (i === index ? digits(typed, 3) : day)),
      }),
    setReviewDays: (typed) => edit({ reviewDays: digits(typed, 2) }),
    setReviewLink: (typed) => edit({ reviewLink: typed }),
    errorAt: (field, index) =>
      shown !== null &&
      shown.field === field &&
      (index === undefined || (shown.field === 'pickupDays' && shown.index === index))
        ? tn(reminderProblemKey(shown))
        : undefined,
    dirty,
    notice,
    clearNotice: () => setNotice(null),
    discard: () => {
      setAttempted(false);
      setDaysTextState(String(baseline.days));
      setLateTextState(String(baseline.late));
      setDraft(reminderDraft(baseline.reminders));
    },
    save,
  };
}

export interface MessagesFormState extends SettingsFormBase {
  readonly sends: boolean;
  readonly setSends: (sends: boolean) => void;
  readonly limit: number | null;
  readonly setLimit: (limit: number | null) => void;
  /** Why the limit cannot be saved, once a save was tried. */
  readonly limitError: string | undefined;
}

/** "WhatsApp otomatis": whether this store sends, and what it may cost a month. */
export function useMessagesForm(saved: StoreMessages): MessagesFormState {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  const [baseline, setBaseline] = useState(saved);
  const [sends, setSends] = useState(saved.sends);
  const [limit, setLimit] = useState<number | null>(saved.monthlyLimit);
  const [attempted, setAttempted] = useState(false);
  const { note: notice, say: setNotice } = useDoneNote();
  const dirty = sends !== baseline.sends || limit !== baseline.monthlyLimit;
  useFollowSaved(saved, (next) => {
    if (sends === baseline.sends) setSends(next.sends);
    if (limit === baseline.monthlyLimit) setLimit(next.monthlyLimit);
    setBaseline(next);
  });
  const valid = limit !== null && limit >= MIN_MESSAGE_LIMIT && limit <= MAX_MESSAGE_LIMIT;

  const save = (onUnchanged?: () => void): void => {
    if (runner.busy) return;
    if (!dirty) {
      onUnchanged?.();
      return;
    }
    if (!valid) {
      setAttempted(true);
      return;
    }
    const sent = { sends, monthlyLimit: limit };
    void runner
      .run(() => runtime.run('setStoreMessages', sent))
      .then((result) => {
        if (result === undefined) return;
        setBaseline(sent);
        setAttempted(false);
        setNotice(tn('repair.messages.saved'));
      });
  };

  return {
    runner,
    sends,
    setSends: (next) => {
      setNotice(null);
      setSends(next);
    },
    limit,
    setLimit: (next) => {
      setNotice(null);
      setLimit(next);
    },
    limitError:
      attempted && !valid
        ? tn('repair.messages.badLimit', {
            min: formatMoney(MIN_MESSAGE_LIMIT),
            max: formatMoney(MAX_MESSAGE_LIMIT),
          })
        : undefined,
    dirty,
    notice,
    clearNotice: () => setNotice(null),
    discard: () => {
      setAttempted(false);
      setSends(baseline.sends);
      setLimit(baseline.monthlyLimit);
    },
    save,
  };
}

export interface PrintSettingsFormState extends SettingsFormBase {
  readonly form: PrintSettingsForm;
  /** Why the phone line cannot be saved, once a save was tried. */
  readonly phoneError: string | undefined;
  /** Where the days the intake terms say are set, while they say them. */
  readonly daysHint: string | undefined;
  readonly edit: (patch: Partial<PrintSettingsForm>) => void;
  /** This device can pick a logo photo. */
  readonly canPickLogo: boolean;
  readonly pickLogo: () => void;
}

export function usePrintSettingsForm(saved: PrintSettings): PrintSettingsFormState {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  const [baseline, setBaseline] = useState<PrintSettingsForm>(() => printSettingsForm(saved));
  const [form, setForm] = useState<PrintSettingsForm>(baseline);
  const { note: notice, say: setNotice } = useDoneNote();
  const { uncollectedDays } = saved;
  // What is saved, and so what counts as a change: the terms with the store's own number of days,
  // which is set in Batas waktu and not by typing over it here.
  const filled: PrintSettingsForm = {
    ...form,
    intakeTerms: storeIntakeTerms({ intakeTerms: form.intakeTerms, uncollectedDays }),
  };
  const dirty = !samePrintSettingsForm(filled, baseline);
  const [attempted, setAttempted] = useState(false);
  // A line already saved stays the store's own: it never keeps the rest from being saved.
  const badPhone = form.phone.trim() !== baseline.phone.trim() && slipPhoneInvalid(form.phone);
  useFollowSaved(saved, (next) => {
    const nextForm = printSettingsForm(next);
    setForm((current) => rebaseForm(current, baseline, nextForm, samePrintSettingsField));
    setBaseline(nextForm);
  });

  const edit = (patch: Partial<PrintSettingsForm>): void => {
    setNotice(null);
    setForm((current) => ({ ...current, ...patch }));
  };

  const pickLogo = (): void => {
    const pick = runtime.pickPhoto;
    if (pick === undefined) return;
    void runner
      .run(() => pick({ title: tn('repair.printSettings.logoTitle'), logo: true }))
      .then((picked) => {
        if (picked !== undefined && picked !== null) edit({ logo: picked.mediaRef });
      });
  };

  const save = (onUnchanged?: () => void): void => {
    if (runner.busy) return;
    if (!dirty) {
      // Another number typed over the days goes back to the store's, where the hint says it is set.
      if (samePrintSettingsForm(form, filled)) onUnchanged?.();
      else setForm(filled);
      return;
    }
    setAttempted(true);
    if (badPhone) return;
    const sent = filled;
    setForm(sent);
    void runner
      .run(() => runtime.run('setPrintSettings', printSettingsInput(sent, uncollectedDays)))
      .then((result) => {
        if (result === undefined) return;
        setBaseline(sent);
        setAttempted(false);
        setNotice(tn('repair.printSettings.saved'));
      });
  };

  return {
    runner,
    form,
    daysHint: saysUncollectedDays(form.intakeTerms)
      ? tn('repair.printSettings.daysHint', {
          setting: tn('repair.uncollected.title'),
          days: uncollectedDays,
        })
      : undefined,
    phoneError: attempted && badPhone ? tn('repair.problem.customerPhone') : undefined,
    edit,
    canPickLogo: runtime.pickPhoto !== undefined,
    pickLogo,
    dirty,
    notice,
    clearNotice: () => setNotice(null),
    discard: () => {
      setAttempted(false);
      setForm(baseline);
    },
    save,
  };
}
