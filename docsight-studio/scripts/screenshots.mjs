// Takes review screenshots of every workspace and of the design gallery.
//
//   node scripts/screenshots.mjs <base-url> <output-dir> [filter] [tiles]
//
// Each page is captured at 1440x900 and 1024x768, in the light and the dark theme.
// The gallery is taller than any screen: it is saved as one long picture and, with the word `tiles` as the
// fourth argument, also as viewport-sized tiles that can be read at full scale.
/* global document -- the callbacks passed to page.evaluate run in the browser */
import { mkdir } from 'node:fs/promises'
import path from 'node:path'

import { chromium } from '@playwright/test'

const [base = 'http://127.0.0.1:5173', out = 'screenshots', filter = '', tiles = ''] = process.argv.slice(2)

const pages = [
  { name: 'ask', path: '/ask' },
  { name: 'ask-plan', path: '/ask', act: async (page) => {
      await page.getByRole('button', { name: /invoice fields|rechnungsfelder/i }).click()
      await page.getByRole('button', { name: /^(plan|planen)$/i }).click()
      await page.getByRole('heading', { name: /^plan$/i }).waitFor()
    } },
  { name: 'inspect', path: '/inspect' },
  { name: 'inspect-scan', path: '/inspect', act: async (page) => {
      await page.getByRole('button', { name: /scan_0113/ }).click()
      await page.locator('[data-testid="viewer-page"] img').waitFor()
      // On a narrow screen the layer panel starts closed.
      if (!(await page.getByRole('group', { name: /^(layers|ebenen)$/i }).isVisible())) await page.getByRole('button', { name: /^(layers|ebenen)$/i }).click()
      await page.getByRole('checkbox', { name: /^(words|wörter)/i }).check()
      await page.getByRole('checkbox', { name: /^(confidence|konfidenz)/i }).check()
      const box = await page.locator('[data-testid="viewer-page"]').boundingBox()
      if (box) await page.mouse.click(box.x + box.width * 0.2, box.y + box.height * 0.335)
    } },
  { name: 'results', path: '/results' },
  { name: 'results-evidence', path: '/results', act: async (page) => {
      await page.getByRole('button', { name: /^(rejected|abgelehnt)/i }).click()
      await page.getByRole('gridcell').nth(7).click()
      await page.locator('[data-testid="viewer-page"] img').waitFor()
    } },
  { name: 'review', path: '/review' },
  { name: 'pipelines', path: '/pipelines' },
  { name: 'design-tokens', path: '/design', full: true },
  { name: 'design-components', path: '/design', full: true, act: async (page) => {
      await page.getByRole('radio', { name: /components|komponenten/i }).click()
    } },
  { name: 'design-product', path: '/design', full: true, act: async (page) => {
      await page.getByRole('radio', { name: /product|produkt/i }).click()
      await page.locator('[data-testid="viewer-page"] img').waitFor()
    } },
  { name: 'design-compare', path: '/design', full: true, act: async (page) => {
      await page.getByRole('radio', { name: /components|komponenten/i }).click()
      await page.getByRole('radio', { name: /light and dark|hell und dunkel/i }).click()
    } },
  { name: 'results-loading', path: '/results?state=loading' },
  { name: 'results-error', path: '/results?state=error', wait: 1800 },
  { name: 'inspect-empty', path: '/inspect?state=empty' },
]
const sizes = [
  { name: '1440', width: 1440, height: 900 },
  { name: '1024', width: 1024, height: 768 },
]
const themes = ['light', 'dark']

await mkdir(out, { recursive: true })
const browser = await chromium.launch()
const problems = []
for (const size of sizes) {
  for (const theme of themes) {
    const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, colorScheme: theme, deviceScaleFactor: 1, locale: 'en-US' })
    const page = await context.newPage()
    page.on('console', (message) => {
      if (message.type() === 'error') problems.push(`[console] ${message.text()}`)
    })
    page.on('pageerror', (error) => problems.push(`[pageerror] ${error.message}`))
    for (const target of pages) {
      if (filter && !target.name.includes(filter)) continue
      try {
        await page.goto(base + target.path, { waitUntil: 'networkidle' })
        await page.evaluate(() => document.fonts.ready)
        if (target.act) await target.act(page)
        await page.waitForTimeout(target.wait ?? 500)
        if (target.full && tiles === 'tiles') {
          const total = await page.evaluate(() => document.querySelector('#main > div')?.scrollHeight ?? 0)
          for (let top = 0, index = 0; top < total; top += size.height - 100, index += 1) {
            await page.evaluate((offset) => document.querySelector('#main > div')?.scrollTo(0, offset), top)
            await page.waitForTimeout(150)
            await page.screenshot({ path: path.join(out, `${target.name}-${size.name}-${theme}-tile${String(index).padStart(2, '0')}.png`) })
          }
          await page.evaluate(() => document.querySelector('#main > div')?.scrollTo(0, 0))
        }
        if (target.full) {
          // The content scrolls inside the shell: grow the viewport so the whole gallery fits in one picture.
          const height = await page.evaluate(() => {
            const scroller = document.querySelector('#main > div')
            return scroller ? scroller.scrollHeight + 96 : 900
          })
          await page.setViewportSize({ width: size.width, height: Math.min(height, 9000) })
          await page.waitForTimeout(300)
        }
        await page.screenshot({ path: path.join(out, `${target.name}-${size.name}-${theme}.png`) })
        if (target.full) await page.setViewportSize({ width: size.width, height: size.height })
      } catch (error) {
        problems.push(`[${target.name} ${size.name} ${theme}] ${error.message.split('\n')[0]}`)
      }
    }
    await context.close()
  }
}
await browser.close()
if (problems.length > 0) {
  console.log(`${problems.length} problem(s):`)
  for (const problem of [...new Set(problems)]) console.log('  ' + problem)
} else console.log('no console errors')
