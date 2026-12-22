// The preview's sheet of debts from before Bolusi, as an owner might fill it: notas for a known and a
// new supplier, bon and Titipan by phone, kasbon by name, and a few rows the import sends back.
import { utf8ToBytes } from '@bolusi/core';

const ROWS = [
  'Jenis;Nama;HP;No nota;Tanggal;Jumlah;Jatuh tempo;Cicilan;Catatan',
  'Utang supplier;Sumber Jaya Sparepart;;SJ-0847;01/12/2026;2.450.000;31/12/2026;;',
  'Utang supplier;CV Cahaya Ponsel;;CP-118;05/12/2026;875.000;05/01/2027;;',
  'Bon;Markus Yikwa;0813-4455-6677;;;400.000;20/12/2026;;Servis bulan lalu',
  'Bon;Ester Mandowen;0821-7766-5544;;;250.000;28/12/2026;;',
  'Titipan;Maria Kogoya;0813-9988-1122;;;300.000;;;',
  'Kasbon;Budi Santoso;;;;600.000;;200.000;',
  'Kasbon;Agus;;;;300.000;;;',
  'Bon;Lukas;;;;100.000;20/12/2026;;',
];

export function demoOpeningSheet(): { readonly name: string; readonly bytes: Uint8Array } {
  return { name: 'sebelum-bolusi.csv', bytes: utf8ToBytes(ROWS.join('\r\n')) };
}
