/** What a lesson says, each sentence on a line of its own, so a line never ends in the middle of one. */
export function sentenceLines(text: string): string {
  return text.replace(/([.?!]) (?=\S)/gu, '$1\n');
}
