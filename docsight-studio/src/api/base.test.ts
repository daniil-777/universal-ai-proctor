import { describe, expect, it } from 'vitest'

import { basePath, signInTarget, withBase, withoutBase } from './base'

const page = (href: string | null) => ({
  querySelector: (selector: string) => (selector === 'base' && href !== null ? ({ getAttribute: () => href } as unknown as Element) : null),
})

describe('basePath', () => {
  it('reads the base the service wrote, without its trailing slash', () => {
    expect(basePath(page('/docsight/'))).toBe('/docsight')
    expect(basePath(page('/a/b/'))).toBe('/a/b')
    expect(basePath(page('/'))).toBe('')
  })
  it('is empty without a base, or with one that is not a path of this site', () => {
    expect(basePath(page(null))).toBe('')
    expect(basePath(undefined)).toBe('')
    expect(basePath(page('http://127.0.0.1:9/'))).toBe('')
    expect(basePath(page('//elsewhere.example/'))).toBe('')
    expect(basePath(page('relative/'))).toBe('')
  })
})

describe('withBase and withoutBase', () => {
  it('put the base in front of a path and take it off again', () => {
    expect(withBase('/v1/voice', '/docsight')).toBe('/docsight/v1/voice')
    expect(withBase('/v1/voice', '')).toBe('/v1/voice')
    expect(withoutBase('/docsight/design/x', '/docsight')).toBe('/design/x')
    expect(withoutBase('/docsight', '/docsight')).toBe('/')
    expect(withoutBase('/docsightx/design', '/docsight')).toBe('/docsightx/design')
    expect(withoutBase('/design', '')).toBe('/design')
  })
})

describe('signInTarget', () => {
  const here = 'http://localhost:8765/docsight/ask' // another origin below: 127.0.0.1
  it('follows a sign-in request to a page of the same site', () => {
    expect(signInTarget({ code: 'api.signin_required', meta: { signin_url: '/?signin=docsight' } }, here)).toBe('http://localhost:8765/?signin=docsight')
    expect(signInTarget({ code: 'api.signin_required', meta: { signin_url: 'http://localhost:8765/login' } }, here)).toBe('http://localhost:8765/login')
  })
  it('never leaves the site and ignores every other answer', () => {
    expect(signInTarget({ code: 'api.signin_required', meta: { signin_url: 'http://127.0.0.1:9/' } }, here)).toBeNull()
    expect(signInTarget({ code: 'api.signin_required', meta: { signin_url: '//127.0.0.1:9/x' } }, here)).toBeNull()
    expect(signInTarget({ code: 'api.signin_required', meta: { signin_url: 'javascript:alert(1)' } }, here)).toBeNull()
    expect(signInTarget({ code: 'api.unauthorized', meta: { signin_url: '/' } }, here)).toBeNull()
    expect(signInTarget({ code: 'api.signin_required', meta: {} }, here)).toBeNull()
    expect(signInTarget(null, here)).toBeNull()
    expect(signInTarget('text', here)).toBeNull()
  })
})
