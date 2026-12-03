import { join } from 'node:path'

import { expect, test } from '../fixtures'

/**
 * Against the real service (playwright.live.config.ts): upload two generated fixtures from Ask, follow the job to
 * its end, then open Inspect and see page 1 with the layout boxes the API sent and a timeline of real stage runs.
 * The `watched` fixture fails the test on any console error and on any request to another host.
 */
const FIXTURES = join(process.env.DOCSIGHT_E2E_DIR!, 'fixtures')
const SHOTS = process.env.DOCSIGHT_E2E_SHOTS ?? join(__dirname, '..', '..', 'test-results', 'live')

test('a job started from Ask is followed to its end and inspected page by page', async ({ page, watched }) => {
  await page.goto('/ask')
  await page.locator('input[type="file"]:not([webkitdirectory])').setInputFiles([join(FIXTURES, 'text', 'text_two_column_en.pdf'), join(FIXTURES, 'scans', 'scan_invoice_de_clean.png')])

  // The shipped `lite` pipeline reads the scan with OCR and finds its layout.
  await page.getByRole('button', { name: 'Advanced' }).click()
  await page.getByRole('combobox', { name: 'Pipeline' }).click()
  await page.getByRole('option', { name: 'lite.yaml' }).click()

  await page.getByRole('button', { name: 'Run', exact: true }).click()
  const card = page.getByRole('region', { name: /^Job / })
  await expect(card).toBeVisible()
  await expect(card).toHaveAttribute('data-job-status', 'finished', { timeout: 150_000 })
  await expect(card.getByText(/2 of 2 pages read/)).toBeVisible()
  await expect(card.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100')
  await page.waitForTimeout(600) // let the bar and the buttons finish their transitions before the picture
  await page.screenshot({ path: join(SHOTS, 'ask-job-finished.png') })

  await card.getByRole('button', { name: 'Open in Inspect' }).click()
  await expect(page).toHaveURL(/\/inspect/)

  // Page 1 of the first document (the scan): the image at the shown width, and one layout box per element the API
  // serves for that page (the overlay holds no logic of its own).
  const image = page.locator('img[src*="/pages/1/image"]')
  await expect(image).toBeVisible()
  await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true)
  const src = new URL((await image.getAttribute('src'))!, page.url())
  expect(Number(src.searchParams.get('width'))).toBeGreaterThan(100)
  expect(Number(src.searchParams.get('width'))).toBeLessThan(4000)
  const documentPath = src.pathname.replace(/\/pages\/1\/image$/, '')
  const served = (await (await page.request.get(`${documentPath}?page=1`)).json()) as { elements: unknown[] }
  expect(served.elements.length).toBeGreaterThan(3)
  await expect.poll(() => page.locator('g[data-layer="layout"] rect').count()).toBe(served.elements.length)

  const timeline = page.locator('section[aria-label="Timeline"]')
  for (const stage of ['assess', 'layout', 'read', 'read.rapidocr', 'tables']) await expect(timeline).toContainText(stage)
  await page.screenshot({ path: join(SHOTS, 'inspect-scan-page1.png') })

  // Decisions: the service's own sentences, such as why the scan was read with OCR.
  await page.getByRole('tab', { name: /Decisions/ }).click()
  await expect(page.getByText(/read with OCR/)).toBeVisible()
  await page.screenshot({ path: join(SHOTS, 'inspect-scan-decisions.png') })

  // Re-run from here: the form is generated from the stage's Config schema; the new run sits beside the old one.
  const readRuns = timeline.getByRole('button').filter({ hasText: 'read.rapidocr' })
  await expect(readRuns).toHaveCount(1)
  await readRuns.first().click()
  await page.getByRole('button', { name: 'Re-run from here' }).click()
  const dialog = page.getByRole('dialog', { name: 'Run read again' })
  await dialog.getByLabel('Line Overlap').fill('0.6')
  await page.screenshot({ path: join(SHOTS, 'inspect-rerun-form.png') })
  await dialog.getByRole('button', { name: 'Run again' }).click()
  await expect(dialog).toBeHidden()
  await expect(readRuns).toHaveCount(2, { timeout: 90_000 })

  // The PDF: its native text layer gives the regions.
  await page.getByRole('region', { name: 'Documents' }).getByRole('button', { name: /text_two_column_en\.pdf/ }).click()
  await expect(page).toHaveURL(/doc=/)
  await expect(page.locator('img[src*="/pages/1/image"]')).toBeVisible()
  await expect.poll(() => page.locator('g[data-layer="layout"] rect').count()).toBeGreaterThan(3)
  await expect(timeline).toContainText('assess')
  await page.screenshot({ path: join(SHOTS, 'inspect-pdf-page1.png') })

  // Results and Review say what they will show, without a failed request.
  await page.getByRole('link', { name: 'Results' }).click()
  await expect(page.getByText('Available when the job has a request')).toBeVisible()
  await page.getByRole('link', { name: 'Review' }).click()
  await expect(page.getByText('Available when the job has a request')).toBeVisible()

  expect(watched.requests.some((url) => url.includes('/events'))).toBe(true)
})
