import { defineConfig } from 'vitest/config';

// The Tanya AI eval (docs/ai.md, "Measuring the answers"): real models, real money, so it runs only
// when asked (`pnpm --filter @bolusi/server ai:eval`) and never with the tests.
export default defineConfig({
  test: {
    name: 'ai-eval',
    environment: 'node',
    root: import.meta.dirname,
    include: ['**/*.eval.ts'],
    globalSetup: ['../test/global-setup.ts'],
    maxWorkers: 1,
    testTimeout: 1_200_000,
    hookTimeout: 120_000,
  },
});
