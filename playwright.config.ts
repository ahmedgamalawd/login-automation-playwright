import { defineConfig, devices } from '@playwright/test';
import { envConfig, selectedTenants } from './config/env';

/**
 * ENV=testing|production picks config/env/<env>.ts; TENANT=key[,key] limits the run (unset = all tenants).
 * Each tenant is one Playwright project named "<env>:<tenant>", so the same test ID runs once per tenant.
 */
const env = envConfig();
const tenants = selectedTenants(env);
const trace = (process.env.PW_TRACE ?? 'off') as 'off' | 'on' | 'retain-on-failure';
const summary = ['./src/reporting/summary-reporter.ts', { outputDir: 'reports' }] as const;

export default defineConfig<{ tenantKey: string }>({
  testDir: 'tests/auth',
  timeout: 120_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1, // one login at a time: avoid rate limits / lockouts on shared environments
  retries: 0,
  // Production: read-only flows only. Any test that changes data must be tagged @write.
  grepInvert: env.readOnly ? /@write/ : undefined,
  // Public repo: in CI only the scrubbed summary goes to logs/artifacts. Playwright's own HTML report and
  // list output can contain typed passwords, URLs and tokens, so they are local-only.
  reporter: process.env.CI ? [summary] : [['list'], ['html', { open: 'never' }], summary],
  use: {
    // Fail fast: a missing element or a stuck page fails its step in seconds, not after the whole test timeout.
    actionTimeout: 20_000,
    navigationTimeout: 45_000,
    // Traces/videos record typed passwords and tokens. Off unless debugging locally.
    trace,
    video: 'off',
    screenshot: process.env.CI ? 'off' : 'only-on-failure',
  },
  projects: tenants.map(t => ({
    name: `${env.name}:${t.key}`,
    use: { ...devices['Desktop Chrome'], tenantKey: t.key },
  })),
});
