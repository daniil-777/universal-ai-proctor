/**
 * Inventory in the browser (docsight stages/inventory*.py): the files a job was given, hashed, sniffed by content and
 * sorted into documents, duplicates and files this build cannot read. A zip archive is unpacked one level deep,
 * within limits that stop archive bombs.
 */
import { unzipSync } from 'fflate'

import type { SourceFile } from '@/api/types'

export type FileKind = 'pdf' | 'image' | 'office' | 'text' | 'email' | 'archive' | 'other'

export const LIMITS = {
  /** Files in one job, archive members included. */
  files: 100,
  /** One file: the readers' own limit (READER_LIMITS.bytes in Cueveris's package). */
  fileBytes: 24 * 1024 * 1024,
  /** Everything a job holds, to stay within a browser tab's memory. */
  jobBytes: 256 * 1024 * 1024,
  /** Pages read per file: the readers' limit. */
  pages: 40,
  /** Unpacked bytes may be at most this many times the archive's own size. */
  archiveRatio: 100,
} as const

const EXTENSIONS: Record<string, string> = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  bmp: 'image/bmp',
  webp: 'image/webp',
  avif: 'image/avif',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  heic: 'image/heic',
  heif: 'image/heif',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  odt: 'application/vnd.oasis.opendocument.text',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  odp: 'application/vnd.oasis.opendocument.presentation',
  txt: 'text/plain',
  text: 'text/plain',
  md: 'text/markdown',
  markdown: 'text/markdown',
  csv: 'text/csv',
  tsv: 'text/tab-separated-values',
  html: 'text/html',
  htm: 'text/html',
  xhtml: 'application/xhtml+xml',
  zip: 'application/zip',
  eml: 'message/rfc822',
  doc: 'application/msword',
  xls: 'application/vnd.ms-excel',
  ppt: 'application/vnd.ms-powerpoint',
}

/** Media types the on-device readers read (DOCUMENT_ACCEPT of Cueveris's package, less its process diagrams). */
const READABLE = new Set([
  'application/pdf', 'image/png', 'image/jpeg', 'image/gif', 'image/bmp', 'image/webp', 'image/avif', 'image/tiff',
  'image/heic', 'image/heif', EXTENSIONS.docx, EXTENSIONS.xlsx, EXTENSIONS.pptx, EXTENSIONS.odt, EXTENSIONS.ods,
  EXTENSIONS.odp, 'text/plain', 'text/markdown', 'text/csv', 'text/tab-separated-values', 'text/html',
  'application/xhtml+xml',
]) // prettier-ignore

export function extensionOf(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? name
  const dot = base.lastIndexOf('.')
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : ''
}

const starts = (bytes: Uint8Array, ...values: number[]) => values.every((value, i) => bytes[i] === value)
const ascii = (bytes: Uint8Array, from: number, text: string) => [...text].every((char, i) => bytes[from + i] === char.charCodeAt(0))

/** The media type by content, as docsight's sniffer decides it; null when the content says nothing. */
export function sniff(bytes: Uint8Array, name: string): string | null {
  const head = bytes.subarray(0, 1024)
  for (let i = 0; i + 5 <= head.length; i++) if (ascii(head, i, '%PDF-')) return 'application/pdf'
  if (starts(bytes, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png'
  if (starts(bytes, 0xff, 0xd8, 0xff)) return 'image/jpeg'
  if (ascii(bytes, 0, 'GIF87a') || ascii(bytes, 0, 'GIF89a')) return 'image/gif'
  if (ascii(bytes, 0, 'BM') && bytes.length > 26) return 'image/bmp'
  if (ascii(bytes, 0, 'RIFF') && ascii(bytes, 8, 'WEBP')) return 'image/webp'
  if (starts(bytes, 0x49, 0x49, 0x2a, 0x00) || starts(bytes, 0x4d, 0x4d, 0x00, 0x2a)) return 'image/tiff'
  if (ascii(bytes, 4, 'ftyp')) {
    const brand = String.fromCharCode(...bytes.subarray(8, 12))
    if (brand.startsWith('avif')) return 'image/avif'
    if (/^hei|^mif1|^msf1/.test(brand)) return 'image/heic'
  }
  if (starts(bytes, 0x50, 0x4b, 0x03, 0x04) || starts(bytes, 0x50, 0x4b, 0x05, 0x06)) {
    const claimed = EXTENSIONS[extensionOf(name)]
    return claimed && (claimed.includes('openxmlformats') || claimed.includes('opendocument')) ? claimed : 'application/zip'
  }
  if (starts(bytes, 0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1)) return EXTENSIONS[extensionOf(name)] ?? 'application/x-ole-storage'
  return null
}

export function kindOf(mediaType: string): FileKind {
  if (mediaType === 'application/pdf') return 'pdf'
  if (mediaType.startsWith('image/')) return 'image'
  if (mediaType === 'message/rfc822') return 'email'
  if (mediaType === 'application/zip') return 'archive'
  if (mediaType.startsWith('text/') || mediaType === 'application/xhtml+xml') return 'text'
  if (/officedocument|opendocument|msword|ms-excel|ms-powerpoint|ole-storage/.test(mediaType)) return 'office'
  return 'other'
}

export function readable(mediaType: string): boolean {
  return READABLE.has(mediaType)
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>)
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

export interface InventoryItem {
  file: File
  source: SourceFile
  docId: string
  kind: FileKind
  /** ok: a document to read; the rest are recorded in the manifest only. */
  status: 'ok' | 'duplicate' | 'container' | 'unsupported' | 'failed'
  reason: string
  error: string | null
  depth: number
}

/** Hashes, sniffs and sorts the files of a job; members of zip archives are added after their archive. */
export async function inventory(files: readonly File[]): Promise<InventoryItem[]> {
  const items: InventoryItem[] = []
  const seen = new Map<string, string>()
  let total = 0

  const add = async (file: File, depth: number, parent: string | null) => {
    if (items.length >= LIMITS.files) {
      items.push(failed(file, depth, parent, 'input.too_many_files', `A job holds at most ${LIMITS.files} files in the browser.`))
      return
    }
    if (file.size > LIMITS.fileBytes || total + file.size > LIMITS.jobBytes) {
      const limit = file.size > LIMITS.fileBytes ? `${LIMITS.fileBytes >> 20} MB per file` : `${LIMITS.jobBytes >> 20} MB per job`
      items.push(failed(file, depth, parent, 'input.too_large', `Files are limited to ${limit} in the browser.`))
      return
    }
    total += file.size
    const bytes = new Uint8Array(await file.arrayBuffer())
    const sha = await sha256Hex(bytes)
    const claimed = EXTENSIONS[extensionOf(file.name)] ?? (file.type || null)
    const mediaType = sniff(bytes, file.name) ?? claimed ?? 'application/octet-stream'
    const source: SourceFile = {
      sha256: sha, path: file.name, media_type: mediaType, size: file.size, parent_sha256: parent,
      duplicate_of: seen.get(sha) ?? null, claimed_media_type: claimed && claimed !== mediaType ? claimed : null,
    } // prettier-ignore
    const kind = kindOf(mediaType)
    const base = { file, source, docId: sha.slice(0, 16), kind, depth, error: null }
    if (source.duplicate_of) {
      items.push({ ...base, status: 'duplicate', reason: `The same bytes as ${source.duplicate_of.slice(0, 16)}.` })
      return
    }
    seen.set(sha, sha)
    if (kind === 'archive') {
      items.push({ ...base, status: 'container', reason: 'A zip archive; its files are read one by one.' })
      await unpack(bytes, file.name, sha, depth)
      return
    }
    if (!readable(mediaType)) {
      items.push({ ...base, status: 'unsupported', reason: `This browser version does not read ${mediaType} files. The docsight service does more formats.` })
      return
    }
    items.push({ ...base, status: 'ok', reason: '' })
  }

  const unpack = async (bytes: Uint8Array, name: string, sha: string, depth: number) => {
    if (depth >= 1) return // one level deep, as a browser tab allows
    let members: Record<string, Uint8Array>
    let unpacked = 0
    try {
      members = unzipSync(bytes, {
        filter: (member) => {
          unpacked += member.originalSize
          return !member.name.endsWith('/') && !/(^|\/)(__MACOSX|\.)/.test(member.name) && unpacked <= bytes.byteLength * LIMITS.archiveRatio && unpacked <= LIMITS.jobBytes
        },
      })
    } catch (error) {
      items.push(failed(new File([], name), depth + 1, sha, 'input.archive_unreadable', `The archive could not be opened: ${error instanceof Error ? error.message : String(error)}`))
      return
    }
    if (unpacked > bytes.byteLength * LIMITS.archiveRatio || unpacked > LIMITS.jobBytes) {
      items.push(failed(new File([], name), depth + 1, sha, 'input.archive_bomb', 'The archive unpacks to far more than its own size, so it was not unpacked.'))
      return
    }
    for (const [member, data] of Object.entries(members).sort(([a], [b]) => a.localeCompare(b))) {
      await add(new File([data as Uint8Array<ArrayBuffer>], `${name}!/${member}`, { type: EXTENSIONS[extensionOf(member)] ?? '' }), depth + 1, sha)
    }
  }

  for (const file of files) await add(file, 0, null)
  return items
}

function failed(file: File, depth: number, parent: string | null, code: string, reason: string): InventoryItem {
  const claimed = EXTENSIONS[extensionOf(file.name)] ?? 'application/octet-stream'
  return {
    file, depth, status: 'failed', reason, error: code, kind: kindOf(claimed), docId: '',
    source: { sha256: '', path: file.name, media_type: claimed, size: file.size, parent_sha256: parent, duplicate_of: null, claimed_media_type: null },
  } // prettier-ignore
}
