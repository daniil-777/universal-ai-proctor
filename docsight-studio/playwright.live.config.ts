import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { defineConfig, devices } from '@playwright/test'

/**
 * The end-to-end test against the real service: `uv run docsight serve` on an ephemeral port, with a workspace
 * (DOCSIGHT_HOME) and generated fixtures in a fresh temporary folder, serving the built Studio
 * (src/docsight/studio/static). Build first: `npm run build && npm run e2e:live`.
 *
 * The port and the folder are chosen once, in the main process; the workers inherit them through the environment.
 */
process.env.DOCSIGHT_E2E_PORT ??= String(20_000 + Math.floor(Math.random() * 20_000))
process.env.DOCSIGHT_E2E_DIR ??= mkdtempSync(join(tmpdir(), 'docsight-e2e-'))
const PORT = Number(process.env.DOCSIGHT_E2E_PORT)
const DIR = process.env.DOCSIGHT_E2E_DIR
const ORIGIN = `http://127.0.0.1:${PORT}`
const FIXTURES = join(DIR, 'fixtures')

export default defineConfig({
  testDir: './e2e/live',
  outputDir: './test-results/live',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 180_000,
  reporter: [['list']],
  use: {
    baseURL: ORIGIN,
    locale: 'en-US',
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } }],
  webServer: {
    command: `uv run docsight eval make-fixtures --out "${FIXTURES}" --family text --family scans && uv run docsight serve --port ${PORT}`,
    cwd: '..',
    url: `${ORIGIN}/health`,
    reuseExistingServer: false,
    timeout: 180_000,
    env: { DOCSIGHT_HOME: join(DIR, 'home'), DOCSIGHT_ALLOWED_ROOTS: FIXTURES },
    stdout: 'ignore',
    stderr: 'pipe',
  },
})
