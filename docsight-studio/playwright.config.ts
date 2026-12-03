import { defineConfig, devices } from '@playwright/test'

/**
 * End-to-end tests of the screens on the sample data: the app is built with VITE_DOCSIGHT_API=mock into dist-e2e
 * (not the package folder, whose build talks to the live service) and served by `vite preview`. The web server
 * command builds first, so `npm run e2e` always tests the current sources. The test against the real service is
 * e2e/live, run by `npm run e2e:live` (playwright.live.config.ts).
 */
const PORT = 4173
const ORIGIN = `http://127.0.0.1:${PORT}`

export default defineConfig({
  testDir: './e2e',
  testIgnore: '**/live/**',
  outputDir: './test-results',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: [['list']],
  use: {
    baseURL: ORIGIN,
    locale: 'en-US',
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1440, height: 900 },
        launchOptions: {
          // A synthetic microphone, so dictation can be tested end to end without hardware or a prompt.
          args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
        },
      },
    },
  ],
  webServer: {
    command: 'VITE_DOCSIGHT_API=mock npx vite build --outDir dist-e2e --emptyOutDir && npx vite preview --outDir dist-e2e',
    url: `${ORIGIN}/ask`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
})
