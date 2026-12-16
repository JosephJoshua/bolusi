// The full date, `14/12/2026`, for what is read away from the screen and later: a printed paper, a
// downloaded sheet, a message to a customer, a typed date field. Every screen says a day with
// `formatDay` from @bolusi/i18n ("Hari ini", "14 Des"); a lint rule keeps `formatDate` here only.
import { formatDate, formatDateTime } from '@bolusi/i18n';

/** `14/12/2026`, on the store's clock. */
export function paperDate(msEpoch: number): string {
  return formatDate(msEpoch);
}

/** `14/12/2026 14.30`, on the store's clock. */
export function paperDateTime(msEpoch: number): string {
  return formatDateTime(msEpoch);
}
