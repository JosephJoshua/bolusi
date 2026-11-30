// The owner's search words in the demo runtimes (no projection behind them): one set for every demo
// module, so words saved on the demo's Pengaturan page change what the demo's searches find.
import { synonymsWith, type Synonyms, type SynonymGroups } from '@bolusi/core';

let groups: SynonymGroups = [];
let synonyms: Synonyms = synonymsWith(groups);

export function demoSearchWords(): SynonymGroups {
  return groups;
}

export function setDemoSearchWords(next: SynonymGroups): void {
  groups = next;
  synonyms = synonymsWith(next);
}

/** What the demo's searches use: the shop vocabulary and the words saved in the demo. */
export function demoSynonyms(): Synonyms {
  return synonyms;
}
