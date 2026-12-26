// Reading a filled stock-opname count sheet from a photo (docs/ai.md). The sheet is the one the app
// printed: numbered rows, each a part, with a box for the count and one for Rusak pieces. The model
// only copies the row numbers and what is written in the boxes, and says which rows it could not
// read clearly; putting a count on its part happens on the device, by the printed row number, and
// the person checks the counts before the usual save. Nothing here touches stock.
import { COUNT_SHEET_MAX, CountSheetReading, type ReadCountSheetRes } from '@bolusi/schemas';

import type { AiRequest } from './gateway.js';
import {
  LEGIBLE_RULE,
  LEGIBLE_SCHEMA,
  allUsed,
  asReading,
  isLegible,
  replyFields,
  replyLines,
  textOf,
  textOrNull,
  topOf,
  wholeOrNull,
} from './paper-reply.js';
import type { AiPart } from './providers.js';

/** A sheet page holds about sixty rows, a few tokens each; a full page fits well inside this. */
const MAX_OUTPUT_TOKENS = 6_000;

const SYSTEM = `You read photos of a filled stock count sheet from a phone-repair shop in Indonesia.
The sheet is printed: a table of numbered rows ("No."), each a part, with two boxes written in by
hand: "Jumlah" (how many pieces were counted) and "Rusak" (damaged pieces). Copy what is written.
Never guess, correct or fill in a number.

Rules:
${LEGIBLE_RULE}
- One entry in "lines" per printed row that has anything written in its boxes, top to bottom.
  "row" is the printed row number from the "No." column, "name" the part's name printed on that
  row, copied as printed.
- "count" is the number written in the "Jumlah" box, "damaged" the one in the "Rusak" box.
  Use null for an empty box. A dash or a zero written in a box is 0.
- "sure" is false when a written number is blurred, crossed out, overwritten, between two rows, or
  could be read two ways (1 or 7, 4 or 9). Give your best reading in that case, never skip it.
- "corrected" is true when a number in the row was crossed out, scribbled over, overwritten or
  written a second time, even when the final one is clear. Then give only the number that stands:
  a crossed-out number is never part of it, so 12 crossed out beside 10 is 10, not 1210.
- "top" is where the middle of the row sits down the photo, in thousandths of the photo's height:
  0 at the top edge, 1000 at the bottom edge. Use null if you cannot tell.
- "reference" is the opname number printed at the top of the sheet (for example "OP-W4M-0003"),
  or null.
- Skip rows with both boxes empty. Skip headings, totals and signatures.
- If the photo is not a count sheet, return an empty "lines" and a null "reference".`;

/** The shape the model must answer in, the same as `CountSheetReading`. */
const SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['legible', 'reference', 'lines'],
  properties: {
    legible: LEGIBLE_SCHEMA,
    reference: { type: ['string', 'null'] },
    lines: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['row', 'name', 'count', 'damaged', 'corrected', 'sure', 'top'],
        properties: {
          row: { type: 'integer' },
          name: { type: 'string' },
          count: { type: ['integer', 'null'] },
          damaged: { type: ['integer', 'null'] },
          corrected: { type: 'boolean' },
          sure: { type: 'boolean' },
          top: { type: ['integer', 'null'] },
        },
      },
    },
  },
};

/** The gateway request for one photo. A reply that does not fit is sent back once. */
export function countSheetRequest(photo: AiPart & { kind: 'image' }): AiRequest<CountSheetReading> {
  return {
    system: SYSTEM,
    messages: [{ role: 'user', parts: [photo, { kind: 'text', text: 'Read this count sheet.' }] }],
    jsonSchema: SCHEMA,
    maxOutputTokens: MAX_OUTPUT_TOKENS,
    parse: parseCountSheet,
  };
}

/** The most rows one photo of a sheet is read into. */
const MAX_ROWS = 1_000;

export function parseCountSheet(text: string): CountSheetReading {
  const reply = replyFields(text);
  const legible = isLegible(reply);
  return asReading(CountSheetReading, {
    reference: textOrNull(reply['reference'], 100),
    lines: replyLines(reply, MAX_ROWS).flatMap((line) => {
      // Without its printed number a row is no row of the sheet: it stays to count again.
      const row = wholeOrNull(line['row'], 1, 10_000);
      if (row === null) return [];
      const boxes = {
        count: wholeOrNull(line['count'], 0, COUNT_SHEET_MAX),
        damaged: wholeOrNull(line['damaged'], 0, COUNT_SHEET_MAX),
      };
      return [
        {
          row,
          name: textOf(line['name'], 200),
          ...boxes,
          // One written over is always looked at: its digits may have run into the ones struck out.
          sure:
            legible && line['sure'] === true && line['corrected'] !== true && allUsed(line, boxes),
          top: topOf(line['top']),
        },
      ];
    }),
  });
}

/** The server's own check over a reading: a row number read twice belongs to no part. */
export function checkCountSheet(reading: CountSheetReading): ReadCountSheetRes {
  const seen = new Map<number, number>();
  for (const line of reading.lines) seen.set(line.row, (seen.get(line.row) ?? 0) + 1);
  const repeatedRows = [...seen].filter(([, times]) => times > 1).map(([row]) => row);
  return { reading, repeatedRows: repeatedRows.sort((a, b) => a - b) };
}
