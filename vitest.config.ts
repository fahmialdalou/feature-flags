import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const alias = {
  '@switchyard/evaluator': fileURLToPath(new URL('./packages/evaluator/src/index.ts', import.meta.url)),
  '@switchyard/sdk': fileURLToPath(new URL('./packages/sdk/src/index.ts', import.meta.url)),
};

export default defineConfig({
  resolve: { alias },
  test: {
    projects: [
      {
        resolve: { alias },
        test: {
          name: 'unit',
          include: ['packages/*/tests/**/*.test.ts', 'apps/server/tests/unit/**/*.test.ts'],
        },
      },
      {
        resolve: { alias },
        test: {
          name: 'integration',
          include: ['apps/server/tests/integration/**/*.test.ts'],
          globalSetup: ['apps/server/tests/integration/global-setup.ts'],
          fileParallelism: false,
          testTimeout: 20_000,
        },
      },
    ],
  },
});
