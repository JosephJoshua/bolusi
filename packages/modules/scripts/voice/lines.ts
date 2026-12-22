/** Prints what Latihan says aloud, for `record.py`: `{ file, speaker, text }` per recording. */
import catalog from '../../src/repair/i18n/id.json' with { type: 'json' };
import type { RepairKey } from '../../src/repair/i18n.js';
import { linesOf, recordingOf } from '../../src/repair/lesson-voice.js';
import { lessonsFor } from '../../src/repair/lessons.js';

/** Whoever comes to the counter, or the colleague, has a voice of their own; the helper says the rest. */
const ASKED_BY: Readonly<Record<string, 'woman' | 'man'>> = {
  receive: 'woman',
  handover: 'man',
  sell: 'woman',
  take: 'man',
  finish: 'man',
  cost: 'woman',
  order: 'woman',
};

const words = (key: RepairKey): string => {
  let at: unknown = catalog;
  for (const part of key.split('.').slice(1)) at = (at as Record<string, unknown>)[part];
  return at as string;
};

const recordings = new Map<string, { file: string; speaker: string; text: string }>();
const every = { tasks: ['receive', 'handover', 'sell', 'closeKas', 'work'] as const };
for (const lesson of lessonsFor({ ...every, hasPermission: () => true })) {
  for (const line of linesOf(lesson)) {
    const text = line
      .map(words)
      .map((part) => (/[.?!]$/u.test(part) ? part : `${part}.`))
      .join(' ');
    const file = recordingOf(text);
    const speaker = line[0] === lesson.asks ? (ASKED_BY[lesson.id] ?? 'helper') : 'helper';
    recordings.set(file, { file, speaker, text });
  }
}
process.stdout.write(`${JSON.stringify([...recordings.values()], null, 1)}\n`);
