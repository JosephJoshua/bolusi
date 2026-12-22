// "Unduh Excel" is on every list of both the phone and the PC (the web app draws the PC's pages): a
// sheet drawn on only one of them is a list the owner cannot take from the other.
import { globSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, test } from 'vitest';

const SRC = path.join(import.meta.dirname, '../src');
const files = globSync('**/*.{ts,tsx}', { cwd: SRC }).map((file) => ({
  file,
  text: readFileSync(path.join(SRC, file), 'utf8'),
}));
const sheets = files.filter(({ file }) => /^[^/]+\/sheets\.tsx?$/.test(file));
const exported = sheets.flatMap(({ file, text }) =>
  [...text.matchAll(/^export function (\w+)/gm)].map((match) => [match[1]!, file] as const),
);

describe('every Excel sheet', () => {
  test('is found', () => expect(exported.length).toBeGreaterThan(10));

  // A hook both of them use is neither under `screens/` nor under `desktop/`, so it counts for both.
  test.each(exported)('%s is taken from the phone and from the PC', (name, home) => {
    const used = files.filter(
      ({ file, text }) => file !== home && new RegExp(`\\b${name}\\b`).test(text),
    );
    expect(used.some(({ file }) => !file.includes('/desktop/'))).toBe(true);
    expect(used.some(({ file }) => !file.includes('/screens/'))).toBe(true);
  });
});
