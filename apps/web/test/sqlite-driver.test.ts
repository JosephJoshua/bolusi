// @vitest-environment node
import { expect, test } from 'vitest';
import { DRIVER_CONFORMANCE_CASES, runDriverConformance } from '@bolusi/test-support';

import { openMemoryWasmDriver } from '../src/core/sqlite-driver.js';

test('driver conformance: the browser SQLite driver passes every case', async () => {
  const results = await runDriverConformance(openMemoryWasmDriver);
  expect(results.filter((result) => !result.passed)).toEqual([]);
  expect(results.map((result) => result.case)).toEqual(
    DRIVER_CONFORMANCE_CASES.map((testCase) => testCase.name),
  );
});
