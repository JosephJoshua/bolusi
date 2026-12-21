import { defineConfig } from 'vitest/config';

import { loadCompiledModules, WORKERS } from '../../vitest.shared.js';

export default defineConfig({
  test: {
    name: 'server',
    environment: 'node',
    server: loadCompiledModules,
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    // Boots THIS project's own real postgres:16 container, migrates a template once, clones a
    // database per file, and proves this run owns it before any test runs (D16, task 81; T-14d).
    // A globalSetup, not a per-file beforeAll, so a foreign/absent stamp aborts the run before the
    // first file rather than after it has already migrated a peer's database.
    globalSetup: ['./test/global-setup.ts'],
    // fileParallelism: RE-ENABLED (was `false`).
    //
    // The old reason — "several suites boot a PGlite instance + full migrate per test … parallel
    // files contend on CPU and time out" — is gone with PGlite. Every DB-backed file now CLONES its
    // own database from a pre-migrated template (a filesystem copy, milliseconds; no WASM boot, no
    // migrate), so there is nothing left to serialise for. The move is for FIDELITY, not speed: the
    // substitute is measurably blind to the silent int8-marshalling class (D16 / T-14f), and the
    // production push pipeline, validation stages, conflict-detection and projection-apply all live
    // in this package and were witnessed only by that blind lane.
    maxWorkers: WORKERS,
    // Clone is milliseconds, but container boot is seconds and this box runs many containers; keep
    // the headroom db-server keeps.
    testTimeout: 60_000,
    hookTimeout: 120_000,
  },
});
