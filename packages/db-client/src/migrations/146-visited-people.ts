// Client migration 146: who works at a store someone here is visiting. Always empty: a visit keeps
// the people of that store in an in-memory table of the same name (core sync/person-store.ts), so
// this device's own directory, which decides who signs in here, never lists them.
import type { ClientMigration } from './types.js';

export const visitedPeopleMigration: ClientMigration = {
  version: 146,
  name: 'visited_people',
  statements: [
    `CREATE TABLE visited_people (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      status TEXT NOT NULL,
      grants TEXT NOT NULL,
      whereabouts TEXT NOT NULL
    )`,
  ],
};
