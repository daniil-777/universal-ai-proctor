import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { Icon } from './Icon'
import { iconNames } from './names'
import { symbols } from './symbols'

describe('Icon', () => {
  it('is decoration unless it is given a name', () => {
    const { container, rerender } = render(<Icon name="search" />)
    const svg = container.querySelector('svg')!
    expect(svg).toHaveAttribute('aria-hidden', 'true')
    expect(svg).not.toHaveAttribute('role')
    rerender(<Icon name="search" label="Search" />)
    expect(screen.getByRole('img', { name: 'Search' })).not.toHaveAttribute('aria-hidden')
  })

  it('draws the filled glyph when asked and when the set has one', () => {
    const path = (ui: React.ReactElement) => render(ui).container.querySelector('path')!.getAttribute('d')
    expect(path(<Icon name="flag" />)).toBe(symbols.flag[0])
    expect(path(<Icon name="flag" filled />)).toBe(symbols.flag[1])
    expect(symbols.search[1]).toBeNull()
    expect(path(<Icon name="search" filled />)).toBe(symbols.search[0])
  })

  it('takes a pixel size and marks a spinning glyph as motion that carries meaning', () => {
    const { container } = render(<Icon name="progress_activity" size={16} spin />)
    const svg = container.querySelector('svg')!
    expect(svg).toHaveStyle({ width: '16px', height: '16px' })
    expect(svg).toHaveClass('ds-spin')
    expect(svg).toHaveAttribute('data-essential-motion')
  })

  it('compiles every symbol to inline path data on the Material grid: no font, no request', () => {
    expect(iconNames.length).toBeGreaterThan(50)
    for (const name of iconNames) {
      const [outlined, filled] = symbols[name]
      expect(outlined.length, name).toBeGreaterThan(10)
      if (filled !== null) expect(filled.length, name).toBeGreaterThan(10)
    }
    const { container } = render(<Icon name="check_circle" />)
    expect(container.querySelector('svg')).toHaveAttribute('viewBox', '0 -960 960 960')
  })

  it('compiles no icon that nothing uses: every glyph in the bundle earns its bytes', () => {
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
    let code = ''
    const walk = (directory: string) => {
      for (const name of readdirSync(directory)) {
        const full = path.join(directory, name)
        if (statSync(full).isDirectory()) walk(full)
        else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) && name !== 'symbols.ts') code += readFileSync(full, 'utf8')
      }
    }
    walk(root)
    const unused = iconNames.filter((name) => !code.includes(`'${name}'`) && !code.includes(`"${name}"`))
    expect(unused).toEqual([])
  })
})
