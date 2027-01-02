// "Isi dari pesan" (product-scope.md, "AI order reading"): the lines the server read from a buyer's
// order, each matched to an item on this device. Words a person matched before for this buyer (or
// anyone) come first; else what the stock list's own search finds, taken only when it is plainly the
// same goods (core search/goods.ts). A doubtful line is left for the person to pick, never guessed.
// They check every line before it goes in the cart, and the lines they picked by hand are learned.
import { goodsRanker, likeliestGoods, namesOtherGoods } from '@bolusi/core';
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
  /** How many the buyer wrote; `qty` is how many go in, which the person may change. */
  readonly written: number;
  readonly qty: number;
  /** The item it goes in the cart as; null when none was plainly it or the person left it out. */
  readonly pick: CartPick | null;
  /** What the device made of it: words learned before, one item plainly it, some alike, or none. */
  readonly found: 'learned' | 'search' | 'unsure' | 'none';
  /** The person picked the item, or left the line out. */
  readonly byHand: boolean;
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
      const base = {
        key: keyOf(index),
        said: line.said,
        colour: line.colour,
        written: line.qty,
        qty: line.qty,
      };
      const text = line.colour === null ? line.said : `${line.said} ${line.colour}`;
      const learned = sources.learned.get(orderWordKey(line.said));
      const kept = learned === undefined ? null : await sources.item(learned.itemId);
      // Words once kept for another model than they name are not followed.
      const known = kept !== null && !namesOtherGoods(line.said, kept.name) ? kept : null;
      const match =
        known === null
          ? await searched(line, text, sources)
          : { item: known, found: 'learned' as const };
      const item = match.item === null ? null : await inColourOf(match.item, line.colour, sources);
      return {
        ...base,
        pick: item === null ? null : asPick(item),
        found: match.item !== null && item === null ? 'unsure' : match.found,
        byHand: false,
      };
    }),
  );
}

/** The item the search finds that is plainly what the buyer wrote; else whether some are like it. */
async function searched(
  line: OrderLineReading,
  text: string,
  sources: OrderMatchSources,
): Promise<{ readonly item: FoundItem | null; readonly found: 'search' | 'unsure' | 'none' }> {
  let items = await sources.search(text);
  if (items.length === 0 && line.colour !== null) items = await sources.search(line.said);
  const rank = goodsRanker(items.map((one) => ({ id: one.itemId, name: one.name })));
  const best = likeliestGoods(rank(text));
  if (best?.sure !== true) return { item: null, found: items.length === 0 ? 'none' : 'unsure' };
  return { item: items.find((one) => one.itemId === best.id)!, found: 'search' };
}

/** The words name the product; the colour picks its option. Null when it comes in no such colour. */
async function inColourOf(
  item: FoundItem,
  colour: string | null,
  sources: OrderMatchSources,
): Promise<FoundItem | null> {
  if (item.productId === null || colour === null) return item;
  return optionInColour(await sources.options(item.productId), colour) ?? null;
}

/** The words to learn once the lines go in the cart: those a person picked an item for by hand. */
export function wordsToLearn(
  lines: readonly OrderFillLine[],
): { readonly said: string; readonly itemId: string }[] {
  return lines.flatMap((line) =>
    line.pick === null || !line.byHand ? [] : [{ said: line.said, itemId: line.pick.itemId }],
  );
}
