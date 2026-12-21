// Which files `--shard` gives a runner, and the order they start in. Vitest cuts the list of files
// into equal lengths, which left one runner with twice another's work: the few files that take a
// minute each fell together. Here the slow kinds come first, the longest file of each before the
// shorter ones, and the shards are dealt that list like cards. Starting the slow files first also
// keeps one of them from running alone at the end while the other cores wait.
import { statSync } from 'node:fs';

import { BaseSequencer, type TestSpecification } from 'vitest/node';

/** The kinds of slow file, slowest first; everything else is quick. */
const KINDS = [
  /\/harness\/scenarios\//,
  /\/desktop\/test\/.*-journey/,
  /\/harness\//,
  /\/server\/test\/integration\//,
  /\/desktop\/test\//,
];

/** Slowest first, and the same on every runner whatever order the files were found in. */
function slowestFirst(files: readonly TestSpecification[]): TestSpecification[] {
  return files
    .map((spec) => {
      const kind = KINDS.findIndex((pattern) => pattern.test(spec.moduleId));
      return {
        spec,
        kind: kind === -1 ? KINDS.length : kind,
        size: statSync(spec.moduleId).size,
        id: `${spec.project.name}:${spec.moduleId}`,
      };
    })
    .sort((a, b) => a.kind - b.kind || b.size - a.size || (a.id < b.id ? -1 : 1))
    .map((card) => card.spec);
}

export default class DealtSequencer extends BaseSequencer {
  override shard(files: TestSpecification[]): Promise<TestSpecification[]> {
    const { shard } = this.ctx.config;
    if (shard === undefined) return Promise.resolve(files);
    return Promise.resolve(
      slowestFirst(files).filter((_, place) => {
        // Dealt back and forth, so the first shard does not get the longest of every round.
        const round = Math.floor(place / shard.count);
        const seat = place % shard.count;
        return (round % 2 === 0 ? seat : shard.count - 1 - seat) === shard.index - 1;
      }),
    );
  }

  override sort(files: TestSpecification[]): Promise<TestSpecification[]> {
    return Promise.resolve(slowestFirst(files));
  }
}
