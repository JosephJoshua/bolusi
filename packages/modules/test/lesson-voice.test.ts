// What Latihan says aloud: every sentence has its recording, and one is said at a time.
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import catalog from '../src/repair/i18n/id.json' with { type: 'json' };
import type { RepairKey } from '../src/repair/i18n.js';
import { createLessonSpeaker } from '../src/repair/lesson-speaker.js';
import { linesOf, recordingOf } from '../src/repair/lesson-voice.js';
import { lessonsFor } from '../src/repair/lessons.js';
import { createSilentVoiceDeck } from '../src/screen-kit/staff-chat.js';

const words = (key: RepairKey): string =>
  key
    .split('.')
    .slice(1)
    .reduce<unknown>((at, part) => (at as Record<string, unknown>)[part], catalog) as string;

const sentences = lessonsFor({
  tasks: ['receive', 'handover', 'sell', 'closeKas', 'work'],
  hasPermission: () => true,
}).flatMap((lesson) => linesOf(lesson).map((line) => line.map(words).join(' ')));

test('every sentence of a lesson has its recording, and no recording is left over', () => {
  // Another sentence is another recording: scripts/voice/record.py makes it.
  const shipped = readdirSync(
    fileURLToPath(new URL('../assets/lesson-voice', import.meta.url)),
  ).map((file) => file.replace(/\.mp3$/u, ''));
  expect(shipped.sort()).toEqual([...new Set(sentences.map(recordingOf))].sort());
});

test('two different sentences never share a recording', () => {
  const spaced = new Set(sentences.map((sentence) => sentence.replace(/\s/gu, ' ')));
  expect(new Set([...spaced].map(recordingOf)).size).toBe(spaced.size);
});

describe('the speaker', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  const LENGTH_MS = 1_000;
  const speaker = () => {
    const deck = createSilentVoiceDeck(LENGTH_MS);
    const made = createLessonSpeaker({
      deck,
      fileOf: (recording) =>
        recording === 'unrecorded' ? undefined : Promise.resolve(`${recording}.mp3`),
    });
    made.subscribe(() => undefined);
    return { deck, made };
  };
  const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

  test('says one sentence after the other, then waits to be asked again', async () => {
    const { deck, made } = speaker();
    made.say(['asks', 'intro']);
    expect(made.state()).toBe('ready');
    await pass(400);
    expect([made.state(), deck.state().uri]).toEqual(['speaking', 'asks.mp3']);
    await pass(LENGTH_MS + 100);
    expect([made.state(), deck.state().uri]).toEqual(['speaking', 'intro.mp3']);
    await pass(LENGTH_MS + 100);
    expect(made.state()).toBe('ready');
    made.press();
    await pass(0);
    expect([made.state(), deck.state().uri]).toEqual(['speaking', 'asks.mp3']);
  });

  test('a new sentence takes the place of the one being said', async () => {
    const { deck, made } = speaker();
    made.say(['one', 'two']);
    await pass(500);
    made.say(['three']);
    expect(deck.state().playing).toBe(false);
    await pass(400);
    expect(deck.state()).toMatchObject({ uri: 'three.mp3', playing: true });
    await pass(LENGTH_MS + 500);
    expect(deck.state()).toMatchObject({ uri: 'three.mp3', playing: false });
  });

  test('turned off while speaking, it stays off for the next sentences until pressed', async () => {
    const { deck, made } = speaker();
    made.say(['one']);
    await pass(500);
    made.press();
    expect([made.state(), deck.state().playing]).toEqual(['quiet', false]);
    made.say(['two']);
    await pass(500);
    expect([made.state(), deck.state().playing]).toEqual(['quiet', false]);
    made.press();
    await pass(0);
    expect(deck.state()).toMatchObject({ uri: 'two.mp3', playing: true });
  });

  test('has no button where nothing is recorded, as in English', () => {
    const { made } = speaker();
    made.say(['unrecorded']);
    expect(made.state()).toBe('none');
  });
});
