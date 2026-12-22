import { defineConfig, devices } from '@playwright/test';

/**
 * Browser end-to-end tests: the real app (Vite) against the real backend
 * (wrangler dev with the mock AI, so no key and no spend). Ports differ from
 * `npm run dev:*` so both can run at once. The backend starts from an empty
 * local database every run.
 *
 * Locally, `PW_CHANNEL=chrome npm run e2e -w app` uses an installed Chrome;
 * CI installs Playwright's Chromium.
 */
const API = 'http://localhost:8788';
const APP = 'http://localhost:5174';
const channel = process.env.PW_CHANNEL || undefined;

const vars = {
  ENVIRONMENT: 'development',
  AI_PROVIDER: 'mock',
  ATTESTATION_MODE: 'off',
  TOKEN_SECRET: 'e2e-only-secret-not-used-anywhere-else-000000',
  ALLOWED_ORIGINS: APP,
  REVENUECAT_WEBHOOK_AUTH: 'e2e-only-webhook-secret',
};
const varFlags = Object.entries(vars)
  .map(([k, v]) => `--var ${k}:${v}`)
  .join(' ');

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  expect: { timeout: 8_000 },
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: { baseURL: APP, trace: 'retain-on-failure' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], channel, viewport: { width: 1280, height: 900 } } },
    { name: 'phone', use: { ...devices['Pixel 7'], channel } },
  ],
  webServer: [
    {
      command: `rm -rf .wrangler/e2e && npx wrangler d1 migrations apply unstuck --local --persist-to .wrangler/e2e && npx wrangler dev --port 8788 --persist-to .wrangler/e2e ${varFlags}`,
      cwd: '../worker',
      url: `${API}/v1/health`,
      env: { WRANGLER_SEND_METRICS: 'false' },
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      command: 'npx vite --port 5174 --strictPort',
      url: APP,
      env: { VITE_API_URL: API, VITE_FAKE_STORE: '1' },
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
