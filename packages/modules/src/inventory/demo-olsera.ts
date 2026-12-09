// A made-up Olsera product export for the preview app and the tests: the columns Olsera writes, a
// title row above them, products with variants, stock below zero, an item without a sell price, a
// product listed twice, and two items Barang already has. No real store's list is in it.
import { strToU8, zipSync } from 'fflate';

type Cell = string | number | null;

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Column letters from 0: A … Z, AA … */
function column(index: number): string {
  let n = index + 1;
  let out = '';
  while (n > 0) {
    const rest = (n - 1) % 26;
    out = String.fromCharCode(65 + rest) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

/**
 * A one-sheet .xlsx holding these rows. Text goes in the shared strings, as Excel writes it; text
 * starting "inline:" is written inline, as some exporters do.
 */
export function xlsxFromRows(rows: readonly (readonly Cell[])[]): Uint8Array {
  const strings: string[] = [];
  const sheetRows = rows
    .map((row, r) => {
      const cells = row
        .map((value, c) => {
          const ref = `${column(c)}${String(r + 1)}`;
          if (value === null) return '';
          if (typeof value === 'number') return `<c r="${ref}"><v>${String(value)}</v></c>`;
          if (value.startsWith('inline:')) {
            return `<c r="${ref}" t="inlineStr"><is><t>${esc(value.slice(7))}</t></is></c>`;
          }
          strings.push(value);
          return `<c r="${ref}" t="s"><v>${String(strings.length - 1)}</v></c>`;
        })
        .join('');
      return `<row r="${String(r + 1)}">${cells}</row>`;
    })
    .join('');
  return zipSync({
    'xl/workbook.xml': strToU8(
      '<workbook><sheets><sheet name="Produk" sheetId="1" r:id="rId1"/></sheets></workbook>',
    ),
    'xl/_rels/workbook.xml.rels': strToU8(
      '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
    ),
    'xl/sharedStrings.xml': strToU8(
      `<sst>${strings.map((s) => `<si><t xml:space="preserve">${esc(s)}</t></si>`).join('')}</sst>`,
    ),
    'xl/worksheets/sheet1.xml': strToU8(
      `<worksheet><sheetData>${sheetRows}</sheetData></worksheet>`,
    ),
  });
}

const HEADER = [
  'Nama Produk',
  'Variant',
  'Kategori',
  'SKU',
  'Barcode',
  'Qty Stok',
  'Satuan',
  'Harga Beli',
  'Harga Jual di Toko',
] as const;

/** name, variant, category, sku, barcode, stock, cost, price */
type DemoRow = readonly [string, string, string, string, string, number, number, number];

const ROWS: readonly DemoRow[] = [
  ['LCD Samsung A10 / M10 Incell', '', 'SPAREPART', 'LCD-A10', '', 4, 95_000, 185_000],
  ['LCD Samsung A20 / A30 Incell', '', 'SPAREPART', 'LCD-A20', '', 2, 135_000, 250_000],
  ['LCD Oppo A3s / A5 / Realme C1 Original', '', 'SPAREPART', 'LCD-A3S', '', 3, 120_000, 220_000],
  ['LCD Vivo Y12 / Y15 / Y17 / Y11 Fullset', '', 'SPAREPART', 'LCD-Y12', '', -1, 140_000, 260_000],
  ['LCD Xiaomi Redmi 9A / 9C / 10A', '', 'SPAREPART', 'LCD-9A', '', 6, 110_000, 210_000],
  ['LCD iPhone 11 OLED GX', '', 'SPAREPART', 'LCD-IP11', '', 1, 420_000, 750_000],
  ['Baterai Samsung A10 / A10s / A20s', '', 'BATERAI', 'BAT-A10', '', 5, 45_000, 95_000],
  ['Baterai Oppo A3s BLP673', '', 'BATERAI', 'BAT-BLP673', '', 4, 40_000, 90_000],
  ['Baterai Xiaomi Redmi Note 8 BN46', '', 'BATERAI', 'BAT-BN46', '', -3, 48_000, 100_000],
  ['Baterai Vivo Y91 / Y93 / Y95 B-F3', '', 'BATERAI', 'BAT-BF3', '', 2, 47_000, 0],
  ['Konektor cas Type-C universal', '', 'SPAREPART', 'KON-C', '', 12, 3_500, 15_000],
  ['Flexible on/off Oppo A5s', '', 'SPAREPART', 'FLX-A5S', '', 3, 12_000, 35_000],
  ['Flexible on/off Oppo A5s', '', 'SPAREPART', 'FLX-A5S', '', 3, 12_000, 35_000],
  ['Tempered glass 9D full lem Samsung A14', '', 'ACCESSORIES', 'TG-A14', '', 25, 4_000, 25_000],
  [
    'Tempered glass 9D full lem iPhone 13 / 13 Pro',
    '',
    'ACCESSORIES',
    'TG-IP13',
    '',
    18,
    4_500,
    30_000,
  ],
  ['Tempered glass privacy iPhone 11', '', 'ACCESSORIES', 'TG-PRV-IP11', '', 7, 9_000, 45_000],
  [
    'Softcase bening anti crack Samsung A05',
    'Bening',
    'ACCESSORIES',
    'SC-A05-BN',
    '8991234500011',
    10,
    6_000,
    20_000,
  ],
  [
    'Softcase bening anti crack Samsung A05',
    'Hitam',
    'ACCESSORIES',
    'SC-A05-HT',
    '8991234500028',
    6,
    6_000,
    20_000,
  ],
  ['Softcase macaron Oppo A17', 'Ungu', 'ACCESSORIES', 'SC-A17-UN', '', 4, 7_000, 25_000],
  ['Softcase macaron Oppo A17', 'Hijau mint', 'ACCESSORIES', 'SC-A17-HM', '', 3, 7_000, 25_000],
  ['Softcase macaron Oppo A17', 'Pink', 'ACCESSORIES', 'SC-A17-PK', '', 0, 7_000, 25_000],
  ['Kabel data Type-C 2A 1 meter', 'Putih', 'ACCESSORIES', 'KBL-C-PT', '', 20, 8_000, 25_000],
  ['Kabel data Type-C 2A 1 meter', 'Hitam', 'ACCESSORIES', 'KBL-C-HT', '', 15, 8_000, 25_000],
  ['Charger fast charging 18W Type-C', '', 'ACCESSORIES', 'CHG-18W', '', 8, 32_000, 75_000],
  ['Headset bass 3,5 mm', '', 'ACCESSORIES', 'HS-35', '', 14, 9_500, 30_000],
  ['Obeng set 8 in 1 presisi', '', 'TOOL SERVICE', 'TL-OBG8', '', 2, 35_000, 65_000],
  ['Lem B7000 15 ml', '', 'TOOL SERVICE', 'TL-B7000', '', 9, 7_500, 20_000],
  ['Pinset anti statis lurus', '', 'TOOL SERVICE', 'TL-PIN', '', 5, 6_000, 18_000],
  ['Jasa ganti LCD', '', 'Jasa', 'JS-LCD', '', 0, 0, 50_000],
];

/** The made-up export: "Daftar Produk" above the header, as Olsera's sheets start. */
export function demoOlseraRows(): Cell[][] {
  return [
    ['Daftar Produk'],
    [...HEADER],
    ...ROWS.map(([name, variant, category, sku, barcode, stock, cost, price]) => [
      name,
      variant === '' ? null : variant,
      category,
      sku,
      barcode === '' ? null : barcode,
      stock,
      'pcs',
      cost,
      price,
    ]),
  ];
}

export const DEMO_OLSERA_FILE = 'produk-olsera.xlsx';

export function demoOlseraWorkbook(): Uint8Array {
  return xlsxFromRows(demoOlseraRows());
}
