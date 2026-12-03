import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { beforeEach, describe, expect, it } from 'vitest'

import { de } from './de'
import { en, type MessageKey } from './en'
import { loadLocale, locales, t, translate, useLocaleStore } from './index'

const keys = Object.keys(en) as MessageKey[]
const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort()

describe('catalogues', () => {
  it('German has exactly the keys of English', () => {
    expect(Object.keys(de).sort()).toEqual([...keys].sort())
  })

  it('every translation uses the same placeholders as the English text', () => {
    for (const key of keys) {
      expect(new Set(placeholders(de[key])), key).toEqual(new Set(placeholders(en[key])))
    }
  })

  it('a plural pair stays a pair in every locale', () => {
    for (const key of keys) {
      expect(de[key].split(' | ').length, key).toBe(en[key].split(' | ').length)
      expect(en[key].split(' | ').length, key).toBeLessThanOrEqual(2)
    }
  })

  it('no text is empty, and German is actually translated', () => {
    for (const key of keys) {
      expect(en[key].trim(), key).not.toBe('')
      expect(de[key].trim(), key).not.toBe('')
    }
    const same = keys.filter((key) => de[key] === en[key])
    // Product terms, proper names and a few international words are legitimately identical.
    expect(same.length / keys.length).toBeLessThan(0.06)
  })

  it('every key is used by the source, so the catalogue carries no dead text', () => {
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
    const sources: string[] = []
    const walk = (directory: string) => {
      for (const name of readdirSync(directory)) {
        const full = path.join(directory, name)
        if (statSync(full).isDirectory()) {
          if (name !== 'i18n') walk(full)
        } else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) sources.push(readFileSync(full, 'utf8'))
      }
    }
    walk(root)
    const code = sources.join('\n')
    // Keys that are built at run time from a typed value: `task.${task.task}` and friends.
    const dynamic = ['task.', 'level.', 'quality.kind.', 'source.', 'decision.', 'check.', 'design.voice.', 'profile.']
    const unused = keys.filter((key) => !code.includes(`'${key}'`) && !dynamic.some((prefix) => key.startsWith(prefix)))
    expect(unused).toEqual([])
  })

  it('can load the catalogue of every offered locale', async () => {
    expect(locales.map((locale) => locale.id)).toEqual(['en', 'de'])
    for (const locale of locales) await expect(loadLocale(locale.id)).resolves.toBeUndefined()
  })
})

describe('translate', () => {
  it('fills named placeholders and leaves unknown ones alone', () => {
    expect(translate('en', 'viewer.pageOf', { page: 3, count: 12 })).toBe('Page 3 of 12')
    expect(translate('de', 'viewer.pageOf', { page: 3, count: 12 })).toBe('Seite 3 von 12')
    expect(translate('en', 'viewer.pageOf', { page: 3 })).toBe('Page 3 of {count}')
  })

  it('chooses singular or plural by count', () => {
    expect(translate('en', 'json.keys', { count: 1 })).toBe('1 key')
    expect(translate('en', 'json.keys', { count: 3 })).toBe('3 keys')
    expect(translate('en', 'json.keys', { count: 0 })).toBe('0 keys')
    expect(translate('de', 'prompt.fileCount', { count: 1 })).toBe('1 Datei')
    expect(translate('de', 'prompt.fileCount', { count: 248 })).toBe('248 Dateien')
  })
})

describe('t and the locale store', () => {
  beforeEach(() => useLocaleStore.setState({ locale: 'en' }))

  it('translates in the current locale and follows a change', async () => {
    expect(t('common.cancel')).toBe('Cancel')
    await useLocaleStore.getState().setLocale('de')
    expect(t('common.cancel')).toBe('Abbrechen')
  })

  it('remembers the chosen locale', async () => {
    await useLocaleStore.getState().setLocale('de')
    const stored = JSON.parse(localStorage.getItem('docsight.studio.locale')!) as { state: { locale: string } }
    expect(stored.state.locale).toBe('de')
  })
})
