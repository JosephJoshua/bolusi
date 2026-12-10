// "Isi dari pesan" (product-scope.md, "AI order reading"): the lines the server read from a buyer's
// order, each matched to an item on this device. Words a person matched before for this buyer (or
// anyone) come first; else the stock list's own search finds the best guess. The person checks
// every line before it goes in the cart, and the lines they matched by hand are learned.
import type { OrderLineReading, ReadOrderRes } from '@bolusi/schemas';

import type { PaperReadOutcome } from '../screen-kit/paper-read.js';

import { orderWordKey, type LearnedWord } from './order-words.js';

/**
 * The server's AI reading a buyer's order, pasted text or a chat screenshot already in the media
 * queue, as the signed-in person.
 */
export type OrderReader = (
  order: { readonly text: string } | { readonly mediaId: string },
) => Promise<PaperReadOutcome<ReadOrderRes>>;

/** What goes in the cart: an item, or one option of a product. */
export interface CartPick {
  readonly itemId: string;
  readonly name: string;
  /** The stock here; null for Jasa, which keeps none. */
  readonly onHand: number | null;
}

/** One line of the order as the review shows it. */
export interface OrderFillLine {
  readonly key: string;
  /** The buyer's words, the colour after them when one was written. */
  readonly said: string;
  readonly colour: string | null;
  readonly qty: number;
  /** The item it goes in the cart as; null when nothing was found or the person left it out. */
  readonly pick: CartPick | null;
  /** How the device found `suggested`: words learned before, the search, or not at all. */
  readonly found: 'learned' | 'search' | 'none';
  /** The item first offered, to tell whether the person changed it. */
  readonly suggested: string | null;
}

/** A found item, as the stock list reads it. */
export interface FoundItem extends CartPick {
  readonly productId: string | null;
}

/** What matching a line needs from the device's lists. */
export interface OrderMatchSources {
  /** Words learned before, keyed by `orderWordKey`. */
  readonly learned: ReadonlyMap<string, LearnedWord>;
  /** A learned item, if it is still on the list. */
  readonly item: (itemId: string) => Promise<FoundItem | null>;
  /** The options of a product, to take the colour asked for. */
  readonly options: (productId: string) => Promise<readonly FoundItem[]>;
  /** The stock list's search, best first. */
  readonly search: (text: string) => Promise<readonly FoundItem[]>;
}

/** The option whose name holds the colour asked for, if one does. */
export function optionInColour(
  options: readonly FoundItem[],
  colour: string,
): FoundItem | undefined {
  const wanted = orderWordKey(colour);
  if (wanted === '') return undefined;
  return options.find((option) => ` ${orderWordKey(option.name)} `.includes(` ${wanted} `));
}

const asPick = ({ itemId, name, onHand }: FoundItem): CartPick => ({ itemId, name, onHand });

/** Each read line matched to an item, in the order the buyer wrote them. */
export async function matchOrder(
  lines: readonly OrderLineReading[],
  sources: OrderMatchSources,
  keyOf: (index: number) => string,
): Promise<OrderFillLine[]> {
  return Promise.all(
    lines.map(async (line, index): Promise<OrderFillLine> => {
      const base = { key: keyOf(index), said: line.said, colour: line.colour, qty: line.qty };
      const learned = sources.learned.get(orderWordKey(line.said));
      let item = learned === undefined ? null : await sources.item(learned.itemId);
      let found: OrderFillLine['found'] = item === null ? 'none' : 'learned';
      if (item === null) {
        const text = line.colour === null ? line.said : `${line.said} ${line.colour}`;
        item = (await sources.search(text))[0] ?? null;
        if (item === null && line.colour !== null)
          item = (await sources.search(line.said))[0] ?? null;
        if (item !== null) found = 'search';
      }
      // The words name the product; the colour picks its option.
      if (item !== null && item.productId !== null && line.colour !== null) {
        const inColour = optionInColour(await sources.options(item.productId), line.colour);
        if (inColour !== undefined) item = inColour;
      }
      return {
        ...base,
        pick: item === null ? null : asPick(item),
        found,
        suggested: item?.itemId ?? null,
      };
    }),
  );
}

/**
 * The words to learn once the lines go in the cart: every line a person matched, unless the device
 * already knew those words for that item. A line found by the search and kept counts as matched.
 */
export function wordsToLearn(
  lines: readonly OrderFillLine[],
): { readonly said: string; readonly itemId: string }[] {
  return lines.flatMap((line) =>
    line.pick === null || (line.found === 'learned' && line.pick.itemId === line.suggested)
      ? []
      : [{ said: line.said, itemId: line.pick.itemId }],
  );
}
