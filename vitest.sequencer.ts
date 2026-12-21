// How `--shard` splits the suites. Vitest cuts the list of files into equal lengths, which left one
// runner with twice another's work: the few files that take a minute each fell together. Here the
// files of each kind are dealt out like cards, longest first, so every shard gets its share of each.
import { statSync } from 'node:fs';

import { BaseSequencer, type TestSpecification } from 'vitest/node';

/** The kinds, slowest a file first; everything else is quick. */
const KINDS = [
  /\/harness\/scenarios\//,
  /\/harness\//,
  /\/server\/test\/integration\//,
  /\/desktop\/test\//,
];

interface Card {
  readonly spec: TestSpecification;
  readonly kind: number;
  readonly size: number;
}

export default class DealtSequencer extends BaseSequencer {
  override shard(files: TestSpecification[]): Promise<TestSpecification[]> {
    const { shard } = this.ctx.config;
    if (shard === undefined) return Promise.resolve(files);
    const cards = files.map((spec): Card => {
      const kind = KINDS.findIndex((pattern) => pattern.test(spec.moduleId));
      return {
        spec,
        kind: kind === -1 ? KINDS.length : kind,
        size: statSync(spec.moduleId).size,
      };
    });
    // The same order on every runner, whatever order the files were found in: each file goes to
    // exactly one shard.
    const id = (card: Card): string => `${card.spec.project.name}:${card.spec.moduleId}`;
    cards.sort((a, b) => a.kind - b.kind || b.size - a.size || (id(a) < id(b) ? -1 : 1));
    return Promise.resolve(
      cards
        .filter((_, place) => {
          // Dealt back and forth, so the first shard does not get the longest of every round.
          const round = Math.floor(place / shard.count);
          const seat = place % shard.count;
          return (round % 2 === 0 ? seat : shard.count - 1 - seat) === shard.index - 1;
        })
        .map((card) => card.spec),
    );
  }
}
