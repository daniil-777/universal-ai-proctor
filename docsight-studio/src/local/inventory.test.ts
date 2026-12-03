import { zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'

import { extensionOf, inventory, kindOf, LIMITS, readable, sha256Hex, sniff } from './inventory'

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])
const PDF = new TextEncoder().encode('%PDF-1.7\n%âãÏÓ\n1 0 obj <<>> endobj\n')
const file = (bytes: Uint8Array | string, name: string, type = '') => new File([bytes as BlobPart], name, { type })

describe('sniffing a file by its content', () => {
  it('knows the formats the readers take, whatever the name says', () => {
    expect(sniff(PDF, 'scan.png')).toBe('application/pdf')
    expect(sniff(PNG, 'photo.jpg')).toBe('image/png')
    expect(sniff(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), 'x')).toBe('image/jpeg')
    expect(sniff(new TextEncoder().encode('GIF89a....'), 'x')).toBe('image/gif')
    expect(sniff(new Uint8Array([0x49, 0x49, 0x2a, 0x00]), 'x')).toBe('image/tiff')
  })

  it('tells an office file from a plain zip by the name a zip container claims', () => {
    const zip = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0])
    expect(sniff(zip, 'letter.docx')).toBe('application/vnd.openxmlformats-officedocument.wordprocessingml.document')
    expect(sniff(zip, 'bundle.zip')).toBe('application/zip')
    expect(sniff(zip, 'renamed.pdf')).toBe('application/zip')
  })

  it('says nothing about plain text', () => {
    expect(sniff(new TextEncoder().encode('Invoice 42'), 'a.txt')).toBeNull()
  })

  it('sorts media types into kinds and knows which ones it reads', () => {
    expect(kindOf('application/pdf')).toBe('pdf')
    expect(kindOf('image/webp')).toBe('image')
    expect(kindOf('text/csv')).toBe('text')
    expect(kindOf('application/vnd.ms-excel')).toBe('office')
    expect(kindOf('application/zip')).toBe('archive')
    expect(readable('application/pdf')).toBe(true)
    expect(readable('message/rfc822')).toBe(false)
    expect(readable('application/msword')).toBe(false)
    expect(extensionOf('a/b/Report.Final.PDF')).toBe('pdf')
    expect(extensionOf('.hidden')).toBe('')
  })
})

describe('the inventory of a job', () => {
  it('hashes each file, takes doc ids from the hash and records a renamed file', async () => {
    const [pdf, image] = await inventory([file(PDF, 'invoice.pdf'), file(PNG, 'scan.jpg', 'image/jpeg')])
    expect(pdf!.status).toBe('ok')
    expect(pdf!.source.sha256).toBe(await sha256Hex(PDF))
    expect(pdf!.docId).toBe(pdf!.source.sha256.slice(0, 16))
    expect(pdf!.kind).toBe('pdf')
    expect(image!.source.media_type).toBe('image/png')
    expect(image!.source.claimed_media_type).toBe('image/jpeg')
  })

  it('records the second copy of the same bytes as a duplicate of the first', async () => {
    const items = await inventory([file(PDF, 'a.pdf'), file(PDF, 'copy of a.pdf')])
    expect(items.map((item) => item.status)).toEqual(['ok', 'duplicate'])
    expect(items[1]!.source.duplicate_of).toBe(items[0]!.source.sha256)
  })

  it('keeps files it cannot read in the manifest, with the reason', async () => {
    const [mail] = await inventory([file('From: a@example.org\n\nHello', 'note.eml')])
    expect(mail!.status).toBe('unsupported')
    expect(mail!.reason).toMatch(/message\/rfc822/)
  })

  it('refuses a file over the per-file limit without reading it', async () => {
    const big = file('x', 'huge.pdf')
    Object.defineProperty(big, 'size', { value: LIMITS.fileBytes + 1 })
    const [item] = await inventory([big])
    expect(item!.status).toBe('failed')
    expect(item!.error).toBe('input.too_large')
  })

  it('unpacks a zip one level deep and skips folders and hidden files', async () => {
    const inner = zipSync({ 'deep.pdf': PDF })
    const zip = zipSync({ 'docs/invoice.pdf': PDF, 'docs/scan.png': PNG, '__MACOSX/._invoice.pdf': PDF, '.DS_Store': new Uint8Array([1]), 'nested.zip': inner })
    const items = await inventory([file(zip, 'bundle.zip')])
    expect(items[0]!.status).toBe('container')
    const members = items.slice(1)
    expect(members.map((item) => item.source.path)).toEqual(['bundle.zip!/docs/invoice.pdf', 'bundle.zip!/docs/scan.png', 'bundle.zip!/nested.zip'])
    expect(members.every((item) => item.source.parent_sha256 === items[0]!.source.sha256)).toBe(true)
    expect(members.map((item) => item.status)).toEqual(['ok', 'ok', 'container'])
    // The nested archive is listed but not opened.
    expect(items).toHaveLength(4)
  })

  it('does not unpack an archive that grows far beyond its own size', async () => {
    const bomb = zipSync({ 'zeros.txt': new Uint8Array(4 * 1024 * 1024) }, { level: 9 })
    expect(bomb.byteLength * LIMITS.archiveRatio).toBeLessThan(4 * 1024 * 1024)
    const items = await inventory([file(bomb, 'bomb.zip')])
    expect(items.map((item) => item.error)).toEqual([null, 'input.archive_bomb'])
  })

  it('reports a broken archive instead of failing the job', async () => {
    const items = await inventory([file(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]), 'broken.zip')])
    expect(items[1]!.status).toBe('failed')
    expect(items[1]!.error).toBe('input.archive_unreadable')
  })
})
