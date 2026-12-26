import { t } from '@bolusi/i18n';

/** Names as one says them: "Toko A, Toko B dan Gudang". */
export function listed(names: readonly string[]): string {
  return names.length < 2
    ? (names[0] ?? '')
    : t('auth.staff.deviceList', { first: names.slice(0, -1).join(', '), last: names.at(-1)! });
}
