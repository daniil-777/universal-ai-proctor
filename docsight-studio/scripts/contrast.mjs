// Checks every text/background pair of the Studio against WCAG AA and keeps DESIGN.md in step with the tokens.
//
//   npm run contrast             print the contrast table; exit 1 when a pair misses its minimum
//   npm run contrast -- roles    print the table of colour roles
//   npm run contrast -- write    rewrite both tables inside DESIGN.md (between their markers)
//
// The same pairs are asserted by src/styles/tokens.test.ts, which also fails when DESIGN.md is out of date.
import { readFile, writeFile } from 'node:fs/promises'

const css = await readFile(new URL('../src/styles/tokens.css', import.meta.url), 'utf8')
const { pairs, overlay } = JSON.parse(await readFile(new URL('../src/styles/contrast-pairs.json', import.meta.url), 'utf8'))

const tokens = new Map()
for (const match of css.matchAll(/--md-sys-color-([a-z-]+):\s*light-dark\(\s*(#[0-9a-f]{6})\s*,\s*(#[0-9a-f]{6})\s*\)\s*;/g)) tokens.set(match[1], [match[2], match[3]])
const overlays = new Map()
for (const match of css.matchAll(/--ds-(overlay-[a-z-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)) overlays.set(match[1], match[2])

const rgb = (hex) => [1, 3, 5].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16))
const channel = (value) => (value / 255 <= 0.04045 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4)
const luminance = ([r, g, b]) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
const ratio = (a, b) => (Math.max(luminance(a), luminance(b)) + 0.05) / (Math.min(luminance(a), luminance(b)) + 0.05)
const over = (top, bottom, opacity) => top.map((value, index) => value * opacity + bottom[index] * (1 - opacity))

function rolesTable() {
  const lines = ['| Role | Light | Dark |', '| --- | --- | --- |']
  for (const [role, [light, dark]] of tokens) lines.push(`| ${role} | \`${light}\` | \`${dark}\` |`)
  return lines.join('\n')
}

function contrastTable() {
  let failed = 0
  const cell = (value, min) => {
    if (value < min) failed += 1
    return `${value.toFixed(2)}${value < min ? ' FAIL' : ''}`
  }
  const lines = ['| Text | Background | Min | Light | Dark | Used for |', '| --- | --- | --- | --- | --- | --- |']
  for (const pair of pairs) {
    const values = [0, 1].map((scheme) => {
      let background = rgb(tokens.get(pair.bg)[scheme])
      if (pair.layer) background = over(rgb(tokens.get(pair.layer.color)[scheme]), background, pair.layer.opacity)
      return ratio(rgb(tokens.get(pair.fg)[scheme]), background)
    })
    const bg = pair.layer ? `${pair.bg} + ${pair.layer.color} ${Math.round(pair.layer.opacity * 100)}%` : pair.bg
    lines.push(`| ${pair.fg} | ${bg} | ${pair.min} | ${cell(values[0], pair.min)} | ${cell(values[1], pair.min)} | ${pair.use} |`)
  }
  for (const pair of overlay) {
    const value = ratio(rgb(overlays.get(pair.fg)), rgb(overlays.get(pair.bg)))
    lines.push(`| ${pair.fg} | ${pair.bg} | ${pair.min} | ${cell(value, pair.min)} | same | ${pair.use} |`)
  }
  return { table: lines.join('\n'), failed }
}

const mode = process.argv[2] ?? 'contrast'
if (mode === 'roles') {
  console.log(rolesTable())
} else if (mode === 'write') {
  const file = new URL('../DESIGN.md', import.meta.url)
  let text = await readFile(file, 'utf8')
  const fill = (name, body) => {
    const pattern = new RegExp(`(<!-- ${name}:start -->)[\\s\\S]*?(<!-- ${name}:end -->)`)
    if (!pattern.test(text)) throw new Error(`DESIGN.md has no ${name} block`)
    text = text.replace(pattern, (_, start, end) => `${start}\n${body}\n${end}`)
  }
  fill('roles', rolesTable())
  fill('contrast', contrastTable().table)
  await writeFile(file, text)
  console.log('DESIGN.md updated')
} else {
  const { table, failed } = contrastTable()
  console.log(table)
  if (failed > 0) {
    console.error(`\n${failed} pair(s) below their minimum.`)
    process.exit(1)
  }
}
