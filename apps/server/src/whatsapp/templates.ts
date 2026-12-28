// The templates automatic messages are sent with, as WhatsApp must approve them for each store's
// account. Their words are WhatsApp's to judge: no sale words, which would make them marketing and
// cost more, and none begins or ends with a value. The values are filled in the order they are
// numbered. Indonesian only, as the customer-facing slips are.
import { formatMoney } from '@bolusi/i18n';
import { greetingName, statusLink, type DueMessage } from '@bolusi/modules/repair';
import type { PublicRepairStatus } from '@bolusi/schemas';

const STOP = 'Balas BERHENTI jika tidak ingin menerima kabar otomatis.';

export const AUTOMATIC_TEMPLATES = {
  servisan_harga_berubah: `Halo {{1}}, ada perubahan biaya servisan HP {{2}} di {{3}}. Total menjadi {{4}}. Lihat rincian dan beri jawaban di {{5}} agar servisan dapat dilanjutkan. ${STOP}`,
  servisan_siap_diambil: `Halo {{1}}, HP {{2}} sudah selesai diperbaiki dan dapat diambil di {{3}}. Sisa bayar {{4}}. Rincian servisan ada di {{5}} jika ingin dilihat. ${STOP}`,
  servisan_belum_diambil: `Halo {{1}}, kami mengingatkan bahwa HP {{2}} sudah selesai diperbaiki dan dapat diambil di {{3}}. Sisa bayar {{4}}. Rincian servisan ada di {{5}} jika ingin dilihat. ${STOP}`,
  servisan_batal_siap_diambil: `Halo {{1}}, servisan HP {{2}} dibatalkan dan HP dapat diambil kembali di {{3}}. Sisa bayar {{4}}. Rincian servisan ada di {{5}} jika ingin dilihat. ${STOP}`,
  servisan_batal_belum_diambil: `Halo {{1}}, kami mengingatkan bahwa HP {{2}} dari servisan yang dibatalkan dapat diambil kembali di {{3}}. Sisa bayar {{4}}. Rincian servisan ada di {{5}} jika ingin dilihat. ${STOP}`,
  servisan_tidak_dapat_diperbaiki: `Halo {{1}}, mohon maaf, HP {{2}} tidak dapat diperbaiki. HP dapat diambil kembali di {{3}}. Sisa bayar {{4}}. Rincian servisan ada di {{5}} jika ingin dilihat. ${STOP}`,
  servisan_tidak_diperbaiki_belum_diambil: `Halo {{1}}, kami mengingatkan bahwa HP {{2}} yang tidak dapat diperbaiki dapat diambil kembali di {{3}}. Sisa bayar {{4}}. Rincian servisan ada di {{5}} jika ingin dilihat. ${STOP}`,
} as const;

export type AutomaticTemplate = keyof typeof AUTOMATIC_TEMPLATES;

export const AUTOMATIC_LANGUAGE = 'id';

function templateOf(due: DueMessage, status: PublicRepairStatus): AutomaticTemplate {
  if (due.about === 'price') return 'servisan_harga_berubah';
  if (status.status === 'unrepairable') {
    return due.reminder
      ? 'servisan_tidak_diperbaiki_belum_diambil'
      : 'servisan_tidak_dapat_diperbaiki';
  }
  if (due.cancelled) {
    return due.reminder ? 'servisan_batal_belum_diambil' : 'servisan_batal_siap_diambil';
  }
  return due.reminder ? 'servisan_belum_diambil' : 'servisan_siap_diambil';
}

/** A value WhatsApp takes: one line, single spaces, never empty and not endless. */
function value(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim();
  return line === '' ? '-' : line.slice(0, 120);
}

/** The template for a due message, and its values from the servisan as its status page shows it. */
export function automaticMessage(
  due: DueMessage,
  status: PublicRepairStatus,
  site: string,
): { readonly template: AutomaticTemplate; readonly values: readonly string[] } {
  const { total, paid } = status.money;
  const amount =
    due.about === 'price'
      ? total + status.pendingPrices.reduce((sum, line) => sum + line.amount, 0)
      : Math.max(0, total - paid);
  const picks = due.about === 'price' ? status.pendingPrices.filter((p) => p.choice != null) : [];
  // A deposit above the bill: the customer collects money too.
  const back = due.about === 'pickup' && paid > total ? paid - total : 0;
  return {
    template: templateOf(due, status),
    values: [
      // "Halo Yakobus", as the counter greets them.
      value(greetingName(due.customerName)),
      value(status.device),
      value(status.store.name),
      value(
        back === 0
          ? picks.length > 0
            ? // One of a few prices, the customer's to pick on their page.
              picks.map((line) => formatMoney(total + line.amount)).join(' atau ')
            : formatMoney(amount)
          : `${formatMoney(amount)} (dikembalikan ke Anda ${formatMoney(back)})`,
      ),
      statusLink(site, due.statusCode),
    ],
  };
}
