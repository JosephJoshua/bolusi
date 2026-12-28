import type { z } from 'zod';

import { NewerDraft } from './drafts.js';

/** The lists of an answer, a conversation, a summary and Beranda whose items stand on their own. */
const ITEM_LISTS: ReadonlySet<PropertyKey> = new Set([
  'at',
  'cards',
  'charts',
  'checks',
  'drafts',
  'figures',
  'findings',
  'moreDrafts',
  'sources',
]);

/**
 * Reads what the server sent when it may be newer than this app: an item it cannot read (a figure,
 * record or card added since) is left out whole, never in part, and the rest is shown. A draft
 * leaves a `newerDraft` in its place, so the drafts it corrects stay closed. Anything else that does
 * not fit fails as usual.
 */
export function readKnown<S extends z.ZodType>(
  schema: S,
  json: unknown,
): z.ZodSafeParseResult<z.output<S>> {
  for (;;) {
    const parsed = schema.safeParse(json);
    if (parsed.success) return parsed;
    const unread = new Map<unknown[], Set<PropertyKey>>();
    const drafted = new Map<unknown[], Record<PropertyKey, unknown>>();
    for (const { path } of parsed.error.issues) {
      const at = path.findIndex((key, i) => ITEM_LISTS.has(key) && typeof path[i + 1] === 'number');
      if (at === -1) return parsed;
      const holder = path
        .slice(0, at)
        .reduce((held, key) => (held as Record<PropertyKey, unknown>)[key], json) as Record<
        PropertyKey,
        unknown
      >;
      const list = holder[path[at]!] as unknown[];
      if (path[at] === 'drafts' || path[at] === 'moreDrafts') drafted.set(list, holder);
      unread.set(list, (unread.get(list) ?? new Set()).add(path[at + 1]!));
    }
    for (const [list, holder] of drafted) {
      const read = [...unread.get(list)!].map((i) => NewerDraft.safeParse(list[i as number]));
      const known = NewerDraft.safeParse(holder['newerDraft']).data?.replaces ?? [];
      holder['newerDraft'] = {
        replaces: [...known, ...read.flatMap((one) => one.data?.replaces ?? [])],
      };
    }
    for (const [list, items] of unread) {
      list.splice(0, list.length, ...list.filter((_, i) => !items.has(i)));
    }
  }
}
