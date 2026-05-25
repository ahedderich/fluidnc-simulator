import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir:   './specs',
  outputDir: './test-results',

  // Each probing sequence can take up to 2 min (slow simulator moves)
  timeout:      180_000,
  // Assertion timeout (e.g. waitForSelector)
  expect: { timeout: 30_000 },

  // Run spec files sequentially — a single gsender instance stays connected
  workers: 1,
  fullyParallel: false,

  reporter: [
    ['list'],
    ['html', { outputFolder: 'playwright-report', open: 'never' }],
  ],

  use: {
    baseURL: 'http://localhost:8000',
    // Required in Docker (no sandbox available)
    launchOptions: {
      args: ['--no-sandbox', '--disable-setuid-sandbox'],
    },
    // Keep browser open between tests in the same worker
    browserName: 'chromium',
    headless: true,
    video: 'retain-on-failure',
    screenshot: 'only-on-failure',
    // Slow down actions slightly so the React UI keeps up
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
  },

  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
  ],
})
