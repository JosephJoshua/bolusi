// What every paper reader does with a model's reply before its shape is checked. One odd line (a
// count of 0, a price with a fraction, text past its limit) never throws the whole page away: the
// value that cannot be used is left out and its line marked for the person, the rest stays as read.
// A reply that is not the reading at all is refused with the reason, and the gateway asks once more.
import { zStoreDay } from '@bolusi/schemas';
import type { z } from 'zod';

type Fields = Readonly<Record<string, unknown>>;

const isFields = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The reply's fields. */
export function replyFields(text: string): Fields {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error('the reply is not JSON');
  }
  if (!isFields(json)) throw new Error('the reply is not an object');
  return json;
}

/** The reply's lines, at most `max`; anything in the list that is no line is left out. */
export function replyLines(reply: Fields, max: number): readonly Fields[] {
  const lines = reply['lines'];
  if (!Array.isArray(lines)) throw new Error('lines: must be a list');
  if (lines.length > max) throw new Error(`lines: at most ${String(max)}`);
  return lines.filter(isFields);
}

/** The cleaned reading, held to its schema all the same. */
export function asReading<T>(schema: z.ZodType<T>, reading: unknown): T {
  const parsed = schema.safeParse(reading);
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0];
  throw new Error(`${issue?.path.join('.') ?? 'reply'}: ${issue?.message ?? 'does not fit'}`);
}

/** Text as read, trimmed and cut to its limit; empty when it is none. */
export function textOf(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max).trim() : '';
}

export const textOrNull = (value: unknown, max: number): string | null =>
  textOf(value, max) || null;

/** A whole number within its limits, or null. */
export function wholeOrNull(value: unknown, min: number, max: number): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max
    ? value
    : null;
}

/** Whether every number the model gave could be used: one that could not leaves its line in doubt. */
export function allUsed(given: Fields, used: Readonly<Record<string, number | null>>): boolean {
  return Object.entries(used).every(([key, value]) => value !== null || given[key] == null);
}

/** Where a line sits down the photo, or null. */
export const topOf = (value: unknown): number | null => wholeOrNull(value, 0, 1000);

/** A real calendar day as `YYYY-MM-DD`, or null. */
export const dayOrNull = (value: unknown): string | null => zStoreDay.safeParse(value).data ?? null;

/** What the model is asked of the photo as a whole, before it copies anything. */
export const LEGIBLE_RULE = `- "legible" is about the whole photo, judged first. "poor" when blur, darkness, glare or distance
  leaves the digits to guessing, even if you can give a likely reading; otherwise "clear". One hard
  line on a sharp photo is not "poor".`;
export const LEGIBLE_SCHEMA = { type: 'string', enum: ['clear', 'poor'] };

/** On a photo too poor to read, no line is sure, however sure the model says it is. */
export const isLegible = (reply: Fields): boolean => reply['legible'] !== 'poor';
