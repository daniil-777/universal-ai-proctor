import { expect, test } from './fixtures'

/**
 * One smoke test per workspace: it loads, the heading is right, the screen shows its real content, there are
 * no console errors and no request leaves the Studio's own origin (the last two are checked by the fixture).
 */

test('Ask: the request field, the examples and the profile picker', async ({ page, watched }) => {
  await page.goto('/ask')
  await expect(page).toHaveTitle('Ask · docsight Studio')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('What do you want from these documents?')
  await expect(page.getByRole('textbox', { name: 'What do you want from these documents?' })).toBeVisible()
  await expect(page.getByRole('radiogroup', { name: 'Profile' }).getByRole('radio')).toHaveCount(5)
  await expect(page.getByRole('button', { name: 'Dictate' })).toBeVisible()

  await page.getByRole('button', { name: 'Invoice fields and totals' }).click()
  // Exact: by default a name matches as a substring, and one of the example chips is "Compare plan versions".
  await page.getByRole('button', { name: 'Plan', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Plan' })).toContainText('7 fields to extract')
  expect(watched.requests.length).toBeGreaterThan(0)
})

test('"/" opens Ask', async ({ page, watched }) => {
  await page.goto('/')
  await expect(page).toHaveURL(/\/ask$/)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('What do you want from these documents?')
  expect(watched.errors).toEqual([])
})

test('Inspect: documents, the page with its overlays, the timeline', async ({ page, watched }) => {
  await page.goto('/inspect')
  await expect(page).toHaveTitle('Inspect · docsight Studio')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Inspect')
  await expect(page.getByRole('region', { name: 'Documents' }).getByRole('button', { name: /invoice_07\.pdf/ })).toBeVisible()
  const viewer = page.getByRole('group', { name: 'invoice_07.pdf, page 1 of 3' })
  await expect(viewer.getByRole('img')).toBeVisible()
  await expect(page.locator('g[data-layer="layout"] rect').first()).toBeVisible()
  await expect(page.getByRole('region', { name: 'Timeline' }).getByRole('listitem')).toHaveCount(7)

  // Keyboard: the right arrow turns the page, L hides the layer panel.
  await page.keyboard.press('ArrowRight')
  await expect(page.getByRole('group', { name: 'invoice_07.pdf, page 2 of 3' })).toBeVisible()
  await expect(page.getByRole('group', { name: 'Layers' })).toBeVisible()
  await page.keyboard.press('l')
  await expect(page.getByRole('group', { name: 'Layers' })).toBeHidden()
  expect(watched.errors).toEqual([])
})

test('Results: the grid, a status filter and the evidence of a cell', async ({ page, watched }) => {
  await page.goto('/results')
  await expect(page).toHaveTitle('Results · docsight Studio')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Results')
  const grid = page.getByRole('grid', { name: 'Extracted records' })
  await expect(grid.getByRole('columnheader')).toHaveCount(8)
  await expect(grid.getByRole('row').nth(1)).toContainText('invoice_07.pdf')

  await page.getByRole('group', { name: 'Filter by field status' }).getByRole('button', { name: /^Rejected/ }).click()
  await grid.getByRole('row').nth(1).getByRole('gridcell').nth(7).click()
  const evidence = page.getByRole('complementary', { name: 'Evidence for total' })
  await expect(evidence).toContainText('but the document says')
  await expect(evidence.getByRole('img', { name: /evidence/ })).toBeVisible()
  expect(watched.errors).toEqual([])
})

test('Review: the queue, the decision and its keyboard', async ({ page, watched }) => {
  await page.goto('/review')
  await expect(page).toHaveTitle('Review · docsight Studio')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Review')
  const queue = page.getByRole('region', { name: 'Queue' })
  await expect(queue.getByRole('button').first()).toHaveAttribute('aria-current', 'true')
  const before = await queue.getByRole('button').count()
  await expect(page.getByRole('group', { name: 'Keyboard shortcuts for review' })).toBeVisible()

  await page.keyboard.press('a')
  await expect(queue.getByRole('button')).toHaveCount(before - 1)
  await expect(page.getByRole('status').filter({ hasText: 'Accepted total.' })).toBeVisible()
  expect(watched.errors).toEqual([])
})

test('Pipelines: an honest "not built yet"', async ({ page, watched }) => {
  await page.goto('/pipelines')
  await expect(page).toHaveTitle('Pipelines · docsight Studio')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Pipelines')
  await expect(page.getByRole('heading', { level: 2 })).toHaveText('The pipeline constructor is not built yet')
  expect(watched.errors).toEqual([])
})

test('Design: tokens, components and product, in the current theme and side by side', async ({ page, watched }) => {
  await page.goto('/design')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Design system')
  await expect(page.getByText('surface-container-highest').first()).toBeVisible()
  await page.getByRole('radio', { name: 'Components' }).click()
  await expect(page.getByRole('grid', { name: 'Ten thousand sample rows' })).toHaveAttribute('aria-rowcount', '10001')
  await page.getByRole('radio', { name: 'Light and dark' }).click()
  await expect(page.locator('[data-theme="light"]').first()).toBeVisible()
  await expect(page.locator('[data-theme="dark"]').first()).toBeVisible()
  await page.getByRole('radio', { name: 'Product' }).click()
  await expect(page.getByRole('heading', { name: 'Microphone states' }).first()).toBeVisible()
  expect(watched.errors).toEqual([])
})

test('the bundled fonts are used: Roboto Flex for the interface, Roboto Mono for ids', async ({ page, watched }) => {
  await page.goto('/results')
  await expect(page.getByRole('grid', { name: 'Extracted records' })).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  const families = await page.evaluate(() => [...document.fonts].filter((face) => face.status === 'loaded').map((face) => face.family.replaceAll('"', '')))
  expect(families).toContain('Roboto Flex Variable')
  const fontRequests = watched.requests.filter((url) => url.endsWith('.woff2'))
  expect(fontRequests.length).toBeGreaterThan(0)
  for (const url of fontRequests) expect(new URL(url).pathname).toMatch(/^\/assets\/roboto-(flex|mono)-/)
})
