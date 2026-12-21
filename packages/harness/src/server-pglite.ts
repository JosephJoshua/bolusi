// The in-process Postgres every harness server runs on, with the real migrations applied. One place
// makes it, so it always carries the extensions the migrations create (pg_trgm, for the chat search
// index): PGlite loads an extension only when it is handed over here.
//
// Creating a cluster and migrating it takes seconds, and a suite boots a server for nearly every
// test. So it is done once, and every server starts from a copy of that untouched cluster's files.
import { readFile, writeFile } from 'node:fs/promises';

import { migrateToLatest, type DB } from '@bolusi/db-server';
import { PGlite } from '@electric-sql/pglite';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { CamelCasePlugin, Kysely, PGliteDialect } from 'kysely';

const EXTENSIONS = { pg_trgm };

/** Names the file a test run's global setup saved the migrated cluster to, for its workers. */
const TEMPLATE_FILE = 'BOLUSI_SERVER_TEMPLATE';

function connect(pglite: PGlite): Kysely<DB> {
  return new Kysely<DB>({
    dialect: new PGliteDialect({ pglite }),
    plugins: [new CamelCasePlugin({ underscoreBetweenUppercaseLetters: true })],
  });
}

async function migratedCluster(): Promise<Blob> {
  const pglite = new PGlite({ extensions: EXTENSIONS });
  const db = connect(pglite);
  await migrateToLatest(db);
  const files = await pglite.dumpDataDir('none');
  await db.destroy();
  return files;
}

let template: Promise<Blob> | undefined;

function loadTemplate(): Promise<Blob> {
  const saved = process.env[TEMPLATE_FILE];
  return saved === undefined
    ? migratedCluster()
    : readFile(saved).then((files) => new Blob([new Uint8Array(files)]));
}

/** A Postgres of its own for one server: migrated, and empty of any tenant. */
export async function openServerDb(): Promise<Kysely<DB>> {
  template ??= loadTemplate();
  return connect(new PGlite({ extensions: EXTENSIONS, loadDataDir: await template }));
}

/** Migrates a cluster into `file`, for every process started after this one to copy. */
export async function saveServerTemplate(file: string): Promise<void> {
  await writeFile(file, Buffer.from(await (await migratedCluster()).arrayBuffer()));
  process.env[TEMPLATE_FILE] = file;
}
