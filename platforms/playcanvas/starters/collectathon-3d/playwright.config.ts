import { defineConfig } from '@playwright/test';

// The kit serves the production bundle on an ephemeral 127.0.0.1 port and passes GAME_URL.
// Run by hand (`npm run build && npm run test:e2e`) and this config serves dist/ itself.
const url = process.env.GAME_URL;
const out = process.env.E2E_OUT ?? 'test-results';

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 300_000,
  expect: { timeout: 10_000 },
  workers: 1,
  retries: 0,
  forbidOnly: true,
  outputDir: `${out}/artifacts`,
  reporter: [['list'], ['json', { outputFile: `${out}/playwright.json` }]],
  use: {
    baseURL: url ?? 'http://127.0.0.1:4179/',
    browserName: 'chromium',
    screenshot: 'only-on-failure',
    trace: 'off',
  },
  projects: [
    { name: 'desktop', grep: /@desktop/, use: { viewport: { width: 1280, height: 720 } } },
    { name: 'phone', grep: /@phone/, use: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 } },
  ],
  ...(url
    ? {}
    : { webServer: { command: 'node tools/serve.mjs --dir dist --port 4179', url: 'http://127.0.0.1:4179/', reuseExistingServer: false } }),
});
