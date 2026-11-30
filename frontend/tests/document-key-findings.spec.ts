import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

async function offlineApp(page: Page, path = '/') {
  const origin = new URL(test.info().project.use.baseURL!).origin;
  const writes: string[] = [];
  const external: string[] = [];
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.context().route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (!['http:', 'https:'].includes(url.protocol)) return route.continue();
    if (url.origin !== origin) {
      external.push(url.origin);
      return route.abort();
    }
    if (!['GET', 'HEAD'].includes(route.request().method())) {
      writes.push(route.request().method() + ' ' + url.pathname);
      return route.abort();
    }
    if (url.pathname.startsWith('/api/')) {
      return route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: '{"error":"Offline fixture"}',
      });
    }
    return route.continue();
  });
  await page.goto(path);
  return { writes, external, errors };
}

test('surgical case renders Key Findings banner and brief, opens cited block diagnostics, and exports Markdown + enriched JSON offline', async ({
  page,
}) => {
  const traffic = await offlineApp(page, '/#surgical-case');
  const section = page.getByRole('region', { name: 'Laparoscopic cholecystectomy' });

  await section.getByRole('button', { name: 'Process example' }).click();
  await expect(
    section.getByRole('list', { name: 'Extracted stage titles' }).getByRole('listitem'),
  ).toHaveCount(6, { timeout: 60_000 });
  await expect(section.locator('.doc-findings-strip')).toContainText(/6 checkpoints/i);

  await section.getByRole('button', { name: 'Open case guide' }).click();
  await expect(page.getByRole('heading', { name: 'Document guide', exact: true })).toBeVisible();

  // Compact above-the-fold banner preserves immediate access to stage controls
  const banner = page.getByRole('region', { name: 'Proctor supervision brief overview' });
  await expect(banner).toBeVisible();
  await expect(banner).toContainText(/\d+% confidence/);
  await expect(banner).toContainText(/\d+% entailed/);
  await expect(page.getByLabel('Current stage')).toBeVisible();

  // Full Key Findings & Proctor Supervision Brief panel
  const panel = page.getByRole('region', { name: 'Key findings and proctor supervision brief' });
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('heading', { name: /Executive summary & process objective/i })).toBeVisible();
  await expect(panel.getByRole('heading', { name: /Proctor supervision strategy/i })).toBeVisible();
  await expect(
    panel.getByRole('heading', { name: /Critical checkpoints & Boolean criteria decision trees/i }),
  ).toBeVisible();
  await expect(panel.getByRole('heading', { name: /Requirements inventory/i })).toBeVisible();
  await expect(panel.getByRole('heading', { name: /Anomalies, conflicts & HITL verification queue/i })).toBeVisible();
  await expect(panel).toContainText(/3 docs/);
  await expect(panel).toContainText(/\d+% entailed/);
  await expect(panel).toContainText('0 ungrounded');
  await expect(panel.locator('.kf-op-badge').first()).toBeVisible();

  // Hazards & Do NOT tab is accessible and renders the hazards section cleanly
  await panel.getByRole('tab', { name: /Hazards & Do NOT/i }).click();
  await expect(panel.getByRole('heading', { name: /High-risk hazards & negated prohibitions/i })).toBeVisible();
  await panel.getByRole('tab', { name: 'All sections' }).click();

  // Clicking a grounded checkpoint provenance chip opens SourceInspector with block diagnostics
  await panel.locator('.kf-checkpoint-card .kf-cite-chip').first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('region', { name: 'Block pipeline diagnostics' })).toBeVisible();
  await expect(dialog.getByRole('status')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);

  // Offline Markdown Proctor Supervision Brief download
  const mdDownload = page.waitForEvent('download');
  await panel.getByRole('button', { name: 'Export brief (.md)' }).click();
  const markdown = await readFile((await (await mdDownload).path())!, 'utf8');
  expect(markdown).toContain('# Proctor Supervision Brief — Key Findings');
  expect(markdown).toContain('## 1. Executive Summary');
  expect(markdown).toContain('## 4. Ordered Supervision Checkpoints & Boolean Criteria Trees');
  expect(markdown).toContain('## 8. Proctor Supervision Strategy');
  expect(markdown).toContain('## 9. Faithfulness & Pipeline Audit Ledger');

  // Export guide JSON carries additive keyFindings + pipelineDiagnostics without breaking existing keys
  const jsonDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export guide' }).click();
  const data = JSON.parse(await readFile((await (await jsonDownload).path())!, 'utf8'));
  expect(data.sources).toHaveLength(3);
  expect(data.graph.stages).toHaveLength(6);
  expect(data.keyFindings).toBeTruthy();
  expect(data.keyFindings.schemaVersion).toBe(1);
  expect(data.keyFindings.supervisionCheckpoints).toHaveLength(6);
  expect(data.keyFindings.faithfulness.zeroUngroundedClaims).toBe(true);
  expect(data.pipelineDiagnostics).toBeTruthy();
  expect(data.pipelineDiagnostics.schemaVersion).toBe(1);
  expect(data.pipelineDiagnostics.sourceSummaries).toHaveLength(3);

  // Verify no duplicate-looking sibling citation chips and zero mobile 390px CSS Grid clipping
  const duplicateChipGroups = await panel.evaluate((root) =>
    Array.from(root.querySelectorAll('.kf-cite-list')).filter((group) => {
      const labels = Array.from(group.querySelectorAll('.kf-cite-chip')).map((el) =>
        (el.textContent ?? '').trim(),
      );
      return new Set(labels).size !== labels.length;
    }).length,
  );
  expect(duplicateChipGroups).toBe(0);

  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const clippedSections = await page.evaluate(() =>
    Array.from(document.querySelectorAll<HTMLElement>('.kf-section, .kf-checkpoint-card')).filter(
      (el) => el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 2,
    ).length,
  );
  expect(clippedSections).toBe(0);

  expect(traffic).toEqual({ writes: [], external: [], errors: [] });
});

test('multi-document zero-stage policy and mismatched table render prominent Key Findings, Prohibited hazards, and arithmetic HITL alerts offline', async ({
  page,
}) => {
  const traffic = await offlineApp(page, '/');

  const policyText = [
    'Cold Chain Receiving & Storage Policy',
    '',
    'Biologic vials must remain between 2 C and 8 C during transport and receiving.',
    'Maintain storage refrigerator temperature <= 8 C and >= 2 C at all times.',
    'DO NOT freeze biologic vials or expose containers to temperatures above 8 C.',
    'Never open sealed thermal shippers before calibrated digital thermometer verification.',
    'Quality inspector and sterile technician must sign the delivery ledger using calibrated thermometer.',
  ].join('\n');

  const ledgerMarkdown = [
    'Batch Inventory Reconciliation Ledger',
    '',
    '| Lot | Item | Units | Cost |',
    '| --- | --- | --- | --- |',
    '| L-101 | Vial pack A | 40 | 200 |',
    '| L-102 | Vial pack B | 55 | 300 |',
    '| Total | All lots | 110 | 500 |',
  ].join('\n');

  await page.getByTestId('local-document-input').setInputFiles([
    {
      name: 'cold-chain-policy.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from(policyText),
    },
    {
      name: 'inventory-ledger.md',
      mimeType: 'text/markdown',
      buffer: Buffer.from(ledgerMarkdown),
    },
  ]);

  const audit = page.getByRole('region', { name: 'Document processing history' });
  await expect(audit).toHaveAttribute('data-outcome', 'complete');
  await expect(audit.locator('.doc-findings-strip')).toContainText(/hazard/i);
  await expect(audit.locator('.doc-findings-strip')).toContainText(/HITL review/i);

  await page.getByRole('button', { name: 'Review document guide' }).click();
  await expect(page.getByText('2 sources · 0 stages · 0 confirmed')).toBeVisible();

  // Zero-stage documents render Key Findings prominently instead of dead-ending
  const panel = page.getByRole('region', { name: 'Key findings and proctor supervision brief' });
  await expect(panel).toBeVisible();
  await expect(panel).toContainText(/2 docs/);
  await expect(panel).toContainText('0 ungrounded');

  // High-risk negated prohibitions surfaced distinctly
  await expect(panel.getByRole('heading', { name: /High-risk hazards & negated prohibitions/i })).toBeVisible();
  await expect(panel.locator('.kf-hazard-card').first()).toContainText('DO NOT · PROHIBITED');
  await expect(panel).toContainText(/DO NOT freeze biologic vials/i);

  // Quantitative thresholds and recovered table arithmetic mismatch surfaced
  await expect(panel).toContainText('Arithmetic mismatch');
  await expect(panel.getByRole('heading', { name: /Table arithmetic audit failures/i })).toBeVisible();
  await expect(panel).toContainText(/Expected\s*95,\s*reported\s*110/i);
  await expect(panel.getByRole('heading', { name: /Human-in-the-Loop \(HITL\) verification queue/i })).toBeVisible();

  // Clicking a hazard provenance chip opens SourceInspector with Prohibited assertion badge
  await panel.locator('.kf-hazard-card .kf-cite-chip').first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  const diagPanel = dialog.getByRole('region', { name: 'Block pipeline diagnostics' });
  await expect(diagPanel).toBeVisible();
  await expect(diagPanel).toContainText('Prohibited');
  await page.keyboard.press('Escape');

  // Verify no horizontal overflow or CSS Grid clipping on desktop or phone widths
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const clippedSections = await page.evaluate(() =>
    Array.from(document.querySelectorAll<HTMLElement>('.kf-section, .kf-checkpoint-card')).filter(
      (el) => el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 2,
    ).length,
  );
  expect(clippedSections).toBe(0);

  expect(traffic).toEqual({ writes: [], external: [], errors: [] });
});
