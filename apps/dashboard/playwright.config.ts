import { defineConfig, devices } from '@playwright/test';

const port = 4200;
const databaseUrl =
  process.env['TEST_DATABASE_URL'] ?? 'postgresql://switchyard:switchyard@localhost:5434/switchyard_test';

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: false,
  workers: 1,
  retries: process.env['CI'] ? 1 : 0,
  reporter: process.env['CI'] ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: { baseURL: `http://localhost:${String(port)}`, trace: 'retain-on-failure' },
  projects: [{ name: 'desktop', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command:
      'pnpm --filter @switchyard/server exec prisma migrate deploy && pnpm --filter @switchyard/server exec tsx src/main.ts',
    url: `http://localhost:${String(port)}/readyz`,
    reuseExistingServer: false,
    env: {
      DATABASE_URL: databaseUrl,
      PORT: String(port),
      SEED_DEMO: 'true',
      SESSION_SECURE_COOKIE: 'false',
      DASHBOARD_DIR: '../dashboard/dist',
      LOG_LEVEL: 'warn',
    },
  },
});
