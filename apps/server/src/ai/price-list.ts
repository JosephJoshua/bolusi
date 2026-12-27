// Reading a shop's own repair price list from a photo (docs/ai.md). The paper is whatever the shop
// kept before the app: a handwritten page, a printed table, a notebook. The model only copies each
// price with what it is for, and says which lines it could not read clearly; which repair type and
// phone each line is, is decided on the device against the business's own lists, and the person
// checks every row on the price sheet before the usual save. Nothing here touches the price list.
import { PRICE_LIST_MAX_RP, PriceListReading, type ReadPriceListRes } from '@bolusi/schemas';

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

/** A dense page holds about a hundred prices, some forty tokens each. */
const MAX_OUTPUT_TOKENS = 8_000;

const SYSTEM = `You read photos of a repair price list from a phone-repair shop in Indonesia. It is
often handwritten: a page, a notebook or a table of what the shop charges to repair each phone.
Copy what is written. Never guess, correct or fill in a price.

Rules:
${LEGIBLE_RULE}
- One entry in "lines" per price, top to bottom, left to right.
- "repair" is the kind of repair the price is for, as written (for example "LCD", "ganti batre",
  "konektor cas"). "phones" is the phone model or models it is for, as written, separated by
  commas (for example "iPhone 11", "A12, A02s").
- A heading that applies to the lines under it (a phone model above a list of repairs, or a repair
  above a list of phones) is repeated in each of those lines. In a table, each price cell is one
  line, with its row heading and its column heading filled in as "phones" and "repair".
- "grade" is the part quality written beside the price (for example "ori", "kw", "incell",
  "oled"), or null when none is written.
- "priceText" is the price exactly as written. "priceRp" is that price in whole rupiah. Shops
  write prices in thousands: "450", "450rb" and "450k" mean 450000; "1,2jt", "1.2jt" and "1.200"
  mean 1200000; "Rp 75.000" means 75000. Use null when the price cannot be read at all.
- "sure" is false when the line is blurred, crossed out, overwritten, or a digit could be read two
  ways (1 or 7, 4 or 9, 3 or 8). Give your best reading in that case, never skip the line.
- "top" is where the middle of the line sits down the photo, in thousandths of the photo's
  height: 0 at the top edge, 1000 at the bottom edge. Use null if you cannot tell.
- Skip shop names, addresses, phone numbers, dates and notes that carry no price.
- If the photo is not a price list, return an empty "lines".`;

/** The shape the model must answer in, the same as `PriceListReading`. */
const SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['legible', 'lines'],
  properties: {
    legible: LEGIBLE_SCHEMA,
    lines: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['repair', 'phones', 'grade', 'priceRp', 'priceText', 'sure', 'top'],
        properties: {
          repair: { type: 'string' },
          phones: { type: 'string' },
          grade: { type: ['string', 'null'] },
          priceRp: { type: ['integer', 'null'] },
          priceText: { type: 'string' },
          sure: { type: 'boolean' },
          top: { type: ['integer', 'null'] },
        },
      },
    },
  },
};

/** The gateway request for one photo. A reply that does not fit is sent back once. */
export function priceListRequest(photo: AiPart & { kind: 'image' }): AiRequest<PriceListReading> {
  return {
    system: SYSTEM,
    messages: [{ role: 'user', parts: [photo, { kind: 'text', text: 'Read this price list.' }] }],
    jsonSchema: SCHEMA,
    maxOutputTokens: MAX_OUTPUT_TOKENS,
    parse: parsePriceList,
  };
}

/** The most prices one photo is read into. */
const MAX_PRICES = 1_000;

export function parsePriceList(text: string): PriceListReading {
  const reply = replyFields(text);
  const legible = isLegible(reply);
  return asReading(PriceListReading, {
    lines: replyLines(reply, MAX_PRICES).flatMap((line) => {
      const price = { priceRp: wholeOrNull(line['priceRp'], 0, PRICE_LIST_MAX_RP) };
      const said = {
        repair: textOf(line['repair'], 200),
        phones: textOf(line['phones'], 500),
        priceText: textOf(line['priceText'], 50),
      };
      if (price.priceRp === null && Object.values(said).every((one) => one === '')) return [];
      return [
        {
          ...said,
          grade: textOrNull(line['grade'], 100),
          ...price,
          sure: legible && line['sure'] === true && allUsed(line, price),
          top: topOf(line['top']),
        },
      ];
    }),
  });
}

/** A repair is never charged under this, so a smaller price was read wrong (thousands dropped). */
const LEAST_PRICE_RP = 1_000;

/** Whether a price as written ("450", "1,2jt") has the digits of the rupiah it was read as. */
function sameDigits(written: string, rp: number): boolean {
  const digits = (text: string) => text.replace(/\D/g, '').replace(/^0+|0+$/g, '');
  return digits(written) === '' || digits(written) === digits(String(rp));
}

/**
 * The server's own check over a reading: a price that is missing, under Rp 1.000 or not in whole
 * hundreds is not what a shop writes on its list, and one whose digits are not those copied beside it
 * was read two ways, so the device marks the line to look at.
 */
export function checkPriceList(reading: PriceListReading): ReadPriceListRes {
  return {
    reading,
    priceChecks: reading.lines.map(
      (line) =>
        line.priceRp !== null &&
        line.priceRp >= LEAST_PRICE_RP &&
        line.priceRp % 100 === 0 &&
        sameDigits(line.priceText, line.priceRp),
    ),
  };
}
