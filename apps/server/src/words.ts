// The shared words (@bolusi/i18n) as the server says them: loaded when first needed, so nothing
// that words a push or an answer depends on what started before it.
import { getI18nInstance, initI18n, monthTitle } from '@bolusi/i18n';

/** The catalog of words, ready to use; formatting money and dates needs it too. */
export function serverWords(): ReturnType<typeof getI18nInstance> {
  try {
    return getI18nInstance();
  } catch {
    return initI18n();
  }
}

/** "Desember 2026" for `2026-12`. */
export function monthWords(month: string): string {
  serverWords();
  return monthTitle({ year: Number(month.slice(0, 4)), month: Number(month.slice(5, 7)) });
}
