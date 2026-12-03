import { expect, test } from './fixtures'

test('from 1024 px the navigation is a rail on the left; below that it is a bar at the bottom', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 })
  await page.goto('/pipelines')
  const nav = page.getByRole('navigation', { name: 'Workspaces' })
  await expect(nav.getByRole('link')).toHaveCount(5)
  const rail = (await nav.boundingBox())!
  expect(rail.x).toBe(0)
  expect(rail.width).toBe(80)
  expect(rail.height).toBeGreaterThan(600)

  await page.setViewportSize({ width: 900, height: 768 })
  const bar = (await nav.boundingBox())!
  expect(bar.width).toBe(900)
  expect(bar.y + bar.height).toBe(768)
  expect(bar.height).toBe(64)
  // Nothing scrolls sideways at either width.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
})

test('the content sits as a rounded sheet on the tinted page', async ({ page }) => {
  await page.goto('/pipelines')
  const main = page.getByRole('main')
  const style = await main.evaluate((element) => {
    const computed = getComputedStyle(element)
    return { radius: computed.borderTopLeftRadius, sheet: computed.backgroundColor, page: getComputedStyle(document.body).backgroundColor }
  })
  expect(style.radius).toBe('16px')
  expect(style.sheet).toBe('rgb(255, 255, 255)')
  expect(style.page).toBe('rgb(240, 244, 249)')
})

test('the theme follows the system, can be forced, and is applied before the first paint after a reload', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto('/pipelines')
  const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor)
  expect(await background()).toBe('rgb(30, 31, 32)')

  await page.getByRole('button', { name: 'Theme: System' }).click()
  await page.getByRole('menuitemradio', { name: 'Light' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  expect(await background()).toBe('rgb(240, 244, 249)')

  // After a reload the choice is there before the app starts: the boot script reads it, not React.
  await page.route('**/assets/index-*.js', (route) => route.abort())
  await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => undefined)
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await page.unroute('**/assets/index-*.js')
})

test('keyboard: the skip link is the first stop and leads to the content; every control shows a focus ring', async ({ page }) => {
  await page.goto('/pipelines')
  await page.keyboard.press('Tab')
  const skip = page.getByRole('link', { name: 'Skip to content' })
  await expect(skip).toBeFocused()
  await expect(skip).toBeInViewport()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/#main$/)

  await page.keyboard.press('Tab')
  const focused = page.locator(':focus')
  await expect(focused).toBeVisible()
  const outline = await focused.evaluate((element) => getComputedStyle(element).outlineStyle + ' ' + getComputedStyle(element).outlineWidth)
  expect(outline).toBe('solid 2px')
})

test('German: the interface switches language and remembers it', async ({ page }) => {
  await page.goto('/ask')
  await page.getByRole('button', { name: 'Help' }).click()
  await page.getByRole('menuitemradio', { name: 'Deutsch' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Was möchten Sie aus diesen Dokumenten wissen?')
  await expect(page.locator('html')).toHaveAttribute('lang', 'de')
  await page.reload()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Was möchten Sie aus diesen Dokumenten wissen?')
  await expect(page.getByRole('navigation', { name: 'Arbeitsbereiche' }).getByRole('link').first()).toHaveText('Anfragen')
})
