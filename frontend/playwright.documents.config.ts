import { defineConfig } from '@playwright/test';

// Exercise the production browser bundle with every application API unavailable.
const origin = 'http://127.0.0.1:4197';
export default defineConfig({
  testDir: './tests', testMatch: ['document-import.spec.ts','document-camera.spec.ts','surgical-case.spec.ts','document-key-findings.spec.ts','processing-motion.spec.ts','workflow-overview.spec.ts'], timeout: 90_000, workers: 1,
  reporter: 'list', outputDir: './test-results/documents',
  use: { baseURL:origin, channel:'chrome', trace:'retain-on-failure', screenshot:'only-on-failure' },
  webServer: { command:'npm run preview -- --host 127.0.0.1 --port 4197 --strictPort', url:origin, reuseExistingServer:false, timeout:30_000 },
});
