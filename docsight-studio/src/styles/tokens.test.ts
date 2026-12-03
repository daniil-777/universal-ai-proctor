import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import { composite, contrastRatio, parseColour, type Rgb } from '@/lib/contrast'

import pairs from './contrast-pairs.json'

// `.href`: under jsdom the global URL is jsdom's own class, which node:url does not accept as an object.
const read = (name: string) => readFileSync(fileURLToPath(new URL(name, import.meta.url).href), 'utf8')
const css = read('./tokens.css')
const themeCss = read('./theme.css')

/** Every `--md-sys-color-*: light-dark(a, b)` of tokens.css, as [light, dark]. */
function colourTokens(): Map<string, [string, string]> {
  const tokens = new Map<string, [string, string]>()
  for (const match of css.matchAll(/--md-sys-color-([a-z-]+):\s*light-dark\(\s*([^,]+?)\s*,\s*([^)]+?)\s*\)\s*;/g)) {
    tokens.set(match[1]!, [match[2]!, match[3]!])
  }
  return tokens
}

function overlayTokens(): Map<string, string> {
  const tokens = new Map<string, string>()
  for (const match of css.matchAll(/--ds-(overlay-[a-z-]+):\s*(#[0-9a-fA-F]{3,6})\s*;/g)) tokens.set(match[1]!, match[2]!)
  return tokens
}

const tokens = colourTokens()
const schemes = ['light', 'dark'] as const

function colour(role: string, scheme: 0 | 1): Rgb {
  const token = tokens.get(role)
  if (!token) throw new Error(`unknown colour role: ${role}`)
  const parsed = parseColour(token[scheme])
  if (!parsed) throw new Error(`cannot parse ${role}: ${token[scheme]}`)
  return parsed
}

describe('design tokens', () => {
  it('defines every colour role once, with a light and a dark value', () => {
    for (const role of ['primary', 'on-primary', 'primary-container', 'secondary-container', 'tertiary', 'surface', 'surface-container-lowest', 'surface-container-low', 'surface-container', 'surface-container-high', 'surface-container-highest', 'on-surface', 'on-surface-variant', 'outline', 'outline-variant', 'error', 'success', 'warning', 'info']) {
      expect(tokens.has(role), role).toBe(true)
    }
    expect(tokens.get('primary')).toEqual(['#0b57d0', '#a8c7fa'])
    expect(tokens.get('background')![0]).toBe('#f0f4f9')
    expect(tokens.get('surface')).toEqual(['#ffffff', '#131314'])
  })

  it('maps every colour role into the Tailwind theme', () => {
    for (const role of tokens.keys()) {
      expect(themeCss, role).toContain(`--color-${role}: var(--md-sys-color-${role});`)
    }
  })

  it('has the shape, elevation, state and motion scales', () => {
    for (const [name, value] of [
      ['--md-sys-shape-corner-extra-small', '4px'],
      ['--md-sys-shape-corner-small', '8px'],
      ['--md-sys-shape-corner-medium', '12px'],
      ['--md-sys-shape-corner-large', '16px'],
      ['--md-sys-shape-corner-extra-large', '28px'],
      ['--md-sys-shape-corner-full', '9999px'],
      ['--md-sys-state-hover-state-layer-opacity', '0.08'],
      ['--md-sys-state-focus-state-layer-opacity', '0.1'],
      ['--md-sys-state-pressed-state-layer-opacity', '0.1'],
      ['--md-sys-motion-easing-standard', 'cubic-bezier(0.2, 0, 0, 1)'],
      ['--md-sys-motion-easing-emphasized-decelerate', 'cubic-bezier(0.05, 0.7, 0.1, 1)'],
      ['--md-sys-typescale-body-medium-size', '0.875rem'],
      ['--md-sys-typescale-body-medium-line-height', '1.25rem'],
      ['--md-sys-typescale-label-medium-size', '0.75rem'],
      ['--md-sys-typescale-label-medium-line-height', '1rem'],
      ['--md-sys-typescale-label-medium-weight', '500'],
      ['--ds-typescale-dense-size', '0.8125rem'],
    ] as const) {
      expect(css, name).toContain(`${name}: ${value};`)
    }
    for (const level of [0, 1, 2, 3]) expect(css).toContain(`--md-sys-elevation-level${level}:`)
  })
})

describe('contrast (WCAG AA)', () => {
  for (const pair of pairs.pairs) {
    for (const scheme of [0, 1] as const) {
      const layer = 'layer' in pair && pair.layer ? ` + ${pair.layer.color} ${Math.round(pair.layer.opacity * 100)}%` : ''
      it(`${schemes[scheme]}: ${pair.fg} on ${pair.bg}${layer} is at least ${pair.min}:1`, () => {
        let background = colour(pair.bg, scheme)
        if ('layer' in pair && pair.layer) background = composite(colour(pair.layer.color, scheme), background, pair.layer.opacity)
        expect(contrastRatio(colour(pair.fg, scheme), background)).toBeGreaterThanOrEqual(pair.min)
      })
    }
  }

  it('overlay labels are readable on their overlay colours', () => {
    const overlay = overlayTokens()
    for (const pair of pairs.overlay) {
      const ratio = contrastRatio(parseColour(overlay.get(pair.fg)!)!, parseColour(overlay.get(pair.bg)!)!)
      expect(ratio, `${pair.fg} on ${pair.bg}`).toBeGreaterThanOrEqual(pair.min)
    }
  })
})

describe('DESIGN.md', () => {
  const doc = read('../../DESIGN.md')

  it('lists every colour role with the values the tokens have today', () => {
    let listed = 0
    for (const [role, [light, dark]] of tokens) {
      if (!/^#[0-9a-f]{6}$/.test(light)) continue
      expect(doc, role).toContain(`| ${role} | \`${light}\` | \`${dark}\` |`)
      listed += 1
    }
    expect(listed).toBeGreaterThan(40)
  })

  it('lists every checked pair with the ratios computed from the tokens (npm run contrast -- write)', () => {
    for (const pair of pairs.pairs) {
      const layered = 'layer' in pair && pair.layer ? pair.layer : null
      const values = ([0, 1] as const).map((scheme) => {
        let background = colour(pair.bg, scheme)
        if (layered) background = composite(colour(layered.color, scheme), background, layered.opacity)
        return contrastRatio(colour(pair.fg, scheme), background).toFixed(2)
      })
      const background = layered ? `${pair.bg} + ${layered.color} ${Math.round(layered.opacity * 100)}%` : pair.bg
      expect(doc).toContain(`| ${pair.fg} | ${background} | ${pair.min} | ${values[0]} | ${values[1]} | ${pair.use} |`)
    }
    expect(doc).not.toContain(' FAIL')
  })
})

describe('contrast maths', () => {
  it('matches the reference values of WCAG', () => {
    expect(contrastRatio([0, 0, 0], [255, 255, 255])).toBeCloseTo(21, 5)
    expect(contrastRatio([255, 255, 255], [255, 255, 255])).toBe(1)
    // #767676 on white is the classic 4.54:1 boundary grey.
    expect(contrastRatio(parseColour('#767676')!, parseColour('#fff')!)).toBeCloseTo(4.54, 2)
  })

  it('parses the colour notations browsers report', () => {
    expect(parseColour('#0B57D0')).toEqual([11, 87, 208])
    expect(parseColour('rgb(11, 87, 208)')).toEqual([11, 87, 208])
    expect(parseColour('rgba(11 87 208 / 0.5)')).toEqual([11, 87, 208])
    expect(parseColour('color(srgb 1 0 0.5)')).toEqual([255, 0, 127.5])
    expect(parseColour('transparent')).toBeNull()
  })

  it('composites a state layer over a background', () => {
    expect(composite([0, 0, 0], [255, 255, 255], 0.1)).toEqual([229.5, 229.5, 229.5])
  })
})
