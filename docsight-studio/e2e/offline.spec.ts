import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { expect, test } from '@playwright/test'

/**
 * The offline rule (invariant 8, spec/09): the built Studio makes no request to any other host.
 *
 * This test reads the built Studio (dist/, which scripts/build-docsight.mjs publishes to GitHub Pages; build it
 * first) and fails when the HTML, CSS or JavaScript contains an absolute URL that is not on the short list below. Everything on that list is text
 * or an identifier that the browser never fetches; each entry says why it is there. Comments in CSS are
 * removed first: a licence banner may link to its project.
 *
 * smoke.spec.ts checks the same promise at run time: no request leaves the Studio's own origin.
 */
const STATIC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../dist')

const ALLOWED: ReadonlyArray<{ pattern: RegExp; why: string }> = [
  {
    pattern: /^http:\/\/www\.w3\.org\/(1998\/Math\/MathML|1999\/xhtml|1999\/xlink|2000\/svg|XML\/1998\/namespace)$/,
    why: 'The five XML namespace identifiers React and SVG need (MathML, XHTML, XLink, SVG, xml:). Names, never fetched.',
  },
  { pattern: /^https:\/\/react\.dev\/errors\/$/, why: 'React builds the link to the text of a minified error from this prefix. Text of an error message.' },
  { pattern: /^https:\/\/reactrouter\.com\//, why: 'Documentation link inside a React Router error message.' },
  { pattern: /^https:\/\/github\.com\/ungap\/url-search-params$/, why: 'Polyfill hint inside a React Router warning.' },
  { pattern: /^http:\/\/localhost$/, why: 'Base that React Router passes to new URL(path, base) to parse relative paths. Parsed, never fetched.' },
  { pattern: /^http:\/\/127\.0\.0\.1$/, why: 'Our own hint that tells a person where to open the Studio for voice input (catalogue text).' },
  // The browser engine (src/local) bundles Cueveris's document readers and writes XLSX files. Their libraries hold
  // the strings below; none is fetched. The cross-browser run of the Pages build also checks at run time that no
  // request leaves the site.
  { pattern: /^http:\/\/www\.w3\.org\/2000\/xmlns\/$/, why: 'The xmlns namespace identifier of the HTML and XML parsers. A name, never fetched.' },
  {
    pattern: /^http:\/\/schemas\.openxmlformats\.org\/(spreadsheetml\/2006\/main|package\/2006\/(content-types|relationships)|officeDocument\/2006\/relationships(\/(officeDocument|worksheet))?)$/,
    why: 'Office Open XML namespace and relationship identifiers in the XLSX export and the DOCX/XLSX readers. Names, never fetched.',
  },
  { pattern: /^http:\/\/www\.ibm\.com\/data\/dtd\/v11\/ibmxhtml1-transitional\.dtd$/, why: 'A doctype the HTML parser compares as text to choose quirks mode.' },
  {
    pattern: /^https:\/\/cdn\.jsdelivr\.net\/npm\/tesseract\.js@v\$\{r\}\/dist\/worker\.min\.js$|^https:\/\/cdn\.jsdelivr\.net\/npm\/tesseract\.js@v[\d.]+\/dist\/worker\.min\.js$/,
    why: 'Tesseract.js’s default worker path, used only when no workerPath is given. The reader always passes same-origin workerPath, corePath and langPath (packages/document-intelligence/src/formats/visual.ts).',
  },
  {
    pattern: /^https:\/\/github\.com\/naptha\/tesseract\.js(\.git|\/issues)?$|^https:\/\/opencollective\.com\/tesseractjs$|^http:\/\/localhost:3000\/dist\/tesseract\.min\.js$/,
    why: 'Tesseract.js’s package.json, which its bundle embeds: repository, issue tracker, funding and a script of its own tests. Metadata text.',
  },
  { pattern: /^https:\/\/github\.com\/Hopding\/pdf-lib$/, why: 'The producer name pdf-lib writes into the info dictionary of a PDF. Text.' },
  { pattern: /^https:\/\/foo\.bar$|^http:\/\/example\.com$/, why: 'Bases pdf.js passes to new URL() to parse a relative link. Parsed, never fetched.' },
  { pattern: /^https:\/\/rolldown\.rs\/in-depth\/bundling-cjs#require-external-modules$/, why: 'Link inside the bundler’s error message for a missing require. Text of an error message.' },
]

const URL_PATTERN = /(?:https?:)?\/\/[a-z0-9][a-z0-9.-]*\.[a-z]{2,}[^\s"'`<>)\\]*|https?:\/\/(?:localhost|\d{1,3}(?:\.\d{1,3}){3})[^\s"'`<>)\\]*/gi

function filesUnder(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const full = path.join(directory, name)
    return statSync(full).isDirectory() ? filesUnder(full) : [full]
  })
}

interface Finding {
  file: string
  url: string
  context: string
}

function scan(file: string): Finding[] {
  let text = readFileSync(file, 'utf8')
  if (file.endsWith('.css')) text = text.replace(/\/\*[\s\S]*?\*\//g, '')
  const findings: Finding[] = []
  for (const match of text.matchAll(URL_PATTERN)) {
    const url = match[0].replace(/[.,;:]+$/, '')
    // "//" also starts a line comment and appears in regular expressions; only "//host.tld" after a URL-ish
    // context counts as protocol-relative.
    if (url.startsWith('//')) {
      const before = text.slice(Math.max(0, match.index - 12), match.index)
      if (!/(?:src|href|url\(|import)\s*[=(]?\s*["'`(]?$/i.test(before)) continue
    }
    if (ALLOWED.some((entry) => entry.pattern.test(url))) continue
    findings.push({ file: path.relative(STATIC, file), url, context: text.slice(Math.max(0, match.index - 60), match.index + url.length + 20) })
  }
  return findings
}

const built = filesUnder(STATIC)

test('the build exists and is self-contained: HTML, CSS, JavaScript, fonts and nothing else', () => {
  const names = built.map((file) => path.relative(STATIC, file))
  expect(names).toContain('index.html')
  expect(names.some((name) => /^assets\/index-.*\.js$/.test(name))).toBe(true)
  expect(names.some((name) => /^assets\/index-.*\.css$/.test(name))).toBe(true)
  expect(names.filter((name) => name.endsWith('.woff2')).length).toBe(4)
  const extensions = new Set(names.map((name) => path.extname(name)))
  expect([...extensions].sort()).toEqual(['.css', '.html', '.js', '.svg', '.woff2'])
  // No source maps: they would ship the sources and, later, document text of fixtures.
  expect(names.filter((name) => name.endsWith('.map'))).toEqual([])
})

test('no built file contains a URL to another host', () => {
  const textFiles = built.filter((file) => /\.(html|css|js|svg)$/.test(file))
  expect(textFiles.length).toBeGreaterThan(3)
  const findings = textFiles.flatMap(scan)
  expect(findings, 'absolute URLs that are not on the allow-list').toEqual([])
})

test('the HTML loads scripts, styles and icons from its own origin only', () => {
  const html = readFileSync(path.join(STATIC, 'index.html'), 'utf8')
  const references = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((match) => match[1]!)
  expect(references.length).toBeGreaterThan(2)
  // Relative to the <base href> that the Pages build writes, or the base itself: never another origin.
  for (const reference of references) expect(reference, reference).not.toMatch(/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i)
  expect(html).not.toMatch(/<link[^>]+rel="(?:preconnect|dns-prefetch)"/)
})

test('the stylesheet takes its fonts from the build and imports nothing', () => {
  const css = built.filter((file) => file.endsWith('.css')).map((file) => readFileSync(file, 'utf8')).join('\n')
  expect(css).not.toMatch(/@import/)
  const urls = [...css.matchAll(/url\(([^)]+)\)/g)].map((match) => match[1]!.replace(/["']/g, ''))
  expect(urls.length).toBeGreaterThanOrEqual(4)
  for (const url of urls) expect(url, url).toMatch(/^(\.\/[\w.-]+\.woff2|\/assets\/[\w.-]+\.woff2|data:)/)
})

test('the scan itself catches what it should', () => {
  const sample = `a{background:url(https://fonts.gstatic.com/s/roboto.woff2)} fetch("https://example.com/collect"); import("//cdn.example.org/x.js")`
  const hosts = [...sample.matchAll(URL_PATTERN)].map((match) => match[0])
  expect(hosts).toEqual(['https://fonts.gstatic.com/s/roboto.woff2', 'https://example.com/collect', '//cdn.example.org/x.js'])
  expect(ALLOWED.some((entry) => entry.pattern.test('https://react.dev/learn'))).toBe(false)
  expect(ALLOWED.some((entry) => entry.pattern.test('http://www.w3.org.evil.example/'))).toBe(false)
  expect(ALLOWED.some((entry) => entry.pattern.test('http://www.w3.org/2000/svg'))).toBe(true)
  expect(ALLOWED.some((entry) => entry.pattern.test('http://www.w3.org/2000/svg/../../anything'))).toBe(false)
  expect(ALLOWED.some((entry) => entry.pattern.test('https://cdn.jsdelivr.net/npm/other/x.js'))).toBe(false)
  expect(ALLOWED.some((entry) => entry.pattern.test('https://github.com/Hopding/pdf-lib/raw/x.js'))).toBe(false)
})
