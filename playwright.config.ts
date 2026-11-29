import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  testMatch: '*.spec.ts',
  timeout: 60000,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  // One retry is enough to absorb a flaky test; more just multiplies the
  // cost of a real failure.
  retries: process.env.CI ? 1 : 0,
  // Specs share fixture files on disk (the test databases and songs), so they
  // must run one at a time per machine. CI gets its parallelism by sharding
  // across runners instead (see .github/workflows/prcheck.yml).
  workers: 1,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
});
