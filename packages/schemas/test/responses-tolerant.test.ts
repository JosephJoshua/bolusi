// What the server answers may hold a field an app not yet updated does not know. Refusing it stops
// that app's sync until the update, so every answer reads tolerantly (sync.ts).
import { expect, test } from 'vitest';
import type { z } from 'zod';

import * as schemas from '../src/index.js';

/** Answers, by how they are named; what a device sends is strict. */
const ANSWER = /(Res|Response|Page|Bundle|BundleSchema|Refusal|Decided|Offer|Part|Charge|Frame)$/;

/**
 * Read strictly on purpose: signed changes (a changed field breaks the signature), what an app must
 * not show in part, such as an AI draft or a filter it would misread, and the parts of a chat
 * message and the opening hours that share their schema with what an app sends.
 */
const STRICT_ON_PURPOSE =
  /^(zPullResponse\.ops|(Read|Ask|Conversation|Charts|Overview|Report|Ahead|Reminders|Summary|Measure)\w*Res|zChat\w*Response\.messages|zAuditPage\.entries\.location|zPublicBookingPage\.hours)/;

type Def = { readonly type?: string; readonly catchall?: z.core.$ZodType; readonly shape?: object };

function strictParts(schema: unknown, path: string, seen = new Set<unknown>()): string[] {
  const def = (schema as { readonly _zod?: { readonly def: Def } } | null)?._zod?.def;
  if (def === undefined || seen.has(schema)) return [];
  seen.add(schema);
  if (def.type === 'object') {
    const strict = (def.catchall?._zod.def as Def | undefined)?.type === 'never' ? [path] : [];
    return [
      ...strict,
      ...Object.entries(def.shape ?? {}).flatMap(([key, one]) =>
        strictParts(one, `${path}.${key}`, seen),
      ),
    ];
  }
  return Object.values(def).flatMap((part: unknown) =>
    (Array.isArray(part) ? part : [part]).flatMap((one) => strictParts(one, path, seen)),
  );
}

test('an app not yet updated reads past a field it does not know, in every answer', () => {
  const answers = Object.entries(schemas).filter(([name]) => ANSWER.test(name));
  expect(answers.map(([name]) => name)).toContain('DeviceBundleSchema');
  const strict = answers.flatMap(([name, schema]) => strictParts(schema, name));
  // The walk finds strict objects at all, so an empty list below means something.
  expect(strict).toContain('zPullResponse.ops');
  expect(strict.filter((path) => !STRICT_ON_PURPOSE.test(path))).toEqual([]);
});
