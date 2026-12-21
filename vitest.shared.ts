import { availableParallelism } from 'node:os';

import { MAX_PARALLEL_FILES } from './packages/db-server/src/testing/budget.js';

/**
 * How many test files run at once, in one pool for all the suites: every core, up to what the test
 * Postgres has connections for. Its lane checks this number as it comes up.
 */
export const WORKERS = Math.min(availableParallelism(), MAX_PARALLEL_FILES);

// Workspace packages a test uses in compiled form (`dist`), loaded by Node itself instead of being
// transformed by Vite again for every run: loading them was more than half of the suites' work.
//
// A package belongs here only when nothing in it needs Vite: no aliased `react-native`, no module a
// test mocks, no TypeScript loaded at run time (db-server's migrations, and so the server and the
// harness, which run them).
const compiled = (packages: readonly string[]): RegExp =>
  new RegExp(`/packages/(?:${packages.join('|')})/dist/`);

const PLAIN = [
  'schemas',
  'i18n',
  'core',
  'db-client',
  'sqlite-test-driver',
  'node-sqlite',
  'test-support',
];

/** For the suites that alias `react-native`: `modules`, `ui` and `device` go through Vite. */
export const loadCompiled = { deps: { external: [compiled(PLAIN)] } };

/** For the suites with no React Native: the feature modules and the PC's components too. */
export const loadCompiledModules = {
  deps: { external: [compiled([...PLAIN, 'modules', 'ui-web', 'device'])] },
};
