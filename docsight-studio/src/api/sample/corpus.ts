/**
 * The sample corpus of the mock back end: 248 invented documents (invoices, bank statements, contracts), some
 * born digital and some scanned, each built deterministically from its index. Company names are fictional.
 */
import type { Document, DocumentSummary, Element, RollupStatus } from '../types'
import { PageBuilder, prng, type BuiltPage } from './page'

/** 12 March 2026, in seconds since the epoch: the day the sample job ran. */
export const T0 = 1_773_300_000

const SUPPLIERS = [
  { name: 'Alpenglow Logistik AG', street: 'Hardturmstrasse 161', city: '8005 Zürich', vat: 'CHE-116.281.710 MWST', slug: 'alpenglow' },
  { name: 'Meridian Laborbedarf GmbH', street: 'Gärtnerstrasse 46', city: '4057 Basel', vat: 'CHE-109.322.551 MWST', slug: 'meridian' },
  { name: 'Brightwater Consulting Ltd', street: '18 Finsbury Square', city: 'London EC2A 1AH', vat: 'GB 927 4410 63', slug: 'brightwater' },
  { name: 'Studio Verde S.r.l.', street: 'Via Tortona 27', city: '20144 Milano', vat: 'IT 07643520567', slug: 'verde' },
  { name: 'Cartonnage Lémanique SA', street: 'Chemin de Mongevon 9', city: '1023 Crissier', vat: 'CHE-105.927.318 TVA', slug: 'lemanique' },
  { name: 'Nordkette Elektrotechnik GmbH', street: 'Eduard-Bodem-Gasse 5', city: '6020 Innsbruck', vat: 'ATU 61458299', slug: 'nordkette' },
] as const

const ITEMS = [
  ['Freight Zürich to Basel, 4 pallets', 420],
  ['Customs clearance', 185],
  ['Pipette tips 200 µl, 10 × 96', 64.5],
  ['Nitrile gloves M, box of 200', 18.9],
  ['Workshop facilitation, per day', 1850],
  ['Travel expenses', 236.4],
  ['Design review, per hour', 165],
  ['Corrugated boxes 400 × 300 mm', 1.35],
  ['Calibration service', 310],
  ['Cable harness type B', 47.8],
  ['Storage, pallet per month', 28],
  ['Insurance surcharge', 39],
] as const

export const money = (value: number) =>
  value.toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).replace(/’/g, "'")

type DocKind = 'invoice' | 'statement' | 'contract'

export interface DocSeed {
  index: number
  docId: string
  path: string
  mediaType: string
  kind: DocKind
  source: 'digital' | 'scan'
  pageCount: number
  supplier: (typeof SUPPLIERS)[number]
  /** What is wrong with this invoice, if anything. Drives page content, field statuses and the queue. */
  issue: 'none' | 'total_mismatch' | 'total_doubtful' | 'vat_format' | 'vat_missing' | 'date_doubtful' | 'number_corrected'
}

export const DOC_COUNT = 248

function hex(random: () => number, length: number): string {
  let out = ''
  while (out.length < length) out += Math.floor(random() * 16).toString(16)
  return out
}

function makeSeed(index: number): DocSeed {
  const random = prng(index * 2654435761 + 17)
  const docId = hex(random, 16)
  const supplier = SUPPLIERS[Math.floor(random() * SUPPLIERS.length)]!
  if (index === 0) {
    return { index, docId, path: 'inbox/invoice_07.pdf', mediaType: 'application/pdf', kind: 'invoice', source: 'digital', pageCount: 3, supplier: SUPPLIERS[0], issue: 'total_mismatch' }
  }
  if (index === 1) {
    return { index, docId, path: 'inbox/scan_0113.jpg', mediaType: 'image/jpeg', kind: 'invoice', source: 'scan', pageCount: 1, supplier: SUPPLIERS[1], issue: 'date_doubtful' }
  }
  if (index % 9 === 4) {
    const month = String((index % 12) + 1).padStart(2, '0')
    return { index, docId, path: `inbox/statements/statement_2026-${month}_${index}.pdf`, mediaType: 'application/pdf', kind: 'statement', source: 'digital', pageCount: 2, supplier, issue: 'none' }
  }
  if (index % 13 === 7) {
    return { index, docId, path: `inbox/contracts/contract_${supplier.slug}_${index}.pdf`, mediaType: 'application/pdf', kind: 'contract', source: 'digital', pageCount: 3, supplier, issue: 'none' }
  }
  const scan = index % 4 === 1
  const roll = random()
  const issue: DocSeed['issue'] =
    roll < 0.035 ? 'total_mismatch' : roll < 0.075 ? 'total_doubtful' : roll < 0.11 ? 'vat_format' : roll < 0.15 ? 'vat_missing' : roll < 0.19 && scan ? 'date_doubtful' : roll > 0.985 ? 'number_corrected' : 'none'
  return {
    index,
    docId,
    path: scan ? `inbox/scans/scan_${String(100 + index).padStart(4, '0')}.jpg` : `inbox/invoice_${String(index + 6).padStart(2, '0')}.pdf`,
    mediaType: scan ? 'image/jpeg' : 'application/pdf',
    kind: 'invoice',
    source: scan ? 'scan' : 'digital',
    pageCount: index % 5 === 0 ? 2 : 1,
    supplier,
    issue,
  }
}

export const seeds: DocSeed[] = Array.from({ length: DOC_COUNT }, (_, index) => makeSeed(index))
export const seedById = new Map(seeds.map((seed) => [seed.docId, seed]))

interface InvoiceFacts {
  number: string
  date: string
  due: string
  lines: Array<{ description: string; quantity: number; unit: number; amount: number }>
  net: number
  vat: number
  total: number
  /** What the document prints as the total: differs from `total` when the invoice does not add up. */
  printedTotal: number
  printedVat: string | null
}

export function invoiceFacts(seed: DocSeed): InvoiceFacts {
  const random = prng(seed.index * 40503 + 3)
  const count = 3 + Math.floor(random() * 4)
  const lines = Array.from({ length: count }, () => {
    const [description, unit] = ITEMS[Math.floor(random() * ITEMS.length)]!
    const quantity = unit > 300 ? 1 + Math.floor(random() * 3) : 2 + Math.floor(random() * 48)
    return { description, quantity, unit, amount: Math.round(quantity * unit * 100) / 100 }
  })
  const net = Math.round(lines.reduce((sum, line) => sum + line.amount, 0) * 100) / 100
  const vat = Math.round(net * 8.1) / 100
  const total = Math.round((net + vat) * 100) / 100
  const day = 1 + Math.floor(random() * 27)
  const month = 1 + Math.floor(random() * 3)
  const two = (value: number) => String(value).padStart(2, '0')
  return {
    number: `INV-2026-${String(412 + seed.index * 7).padStart(4, '0')}`,
    date: `${two(day)}.${two(month)}.2026`,
    due: `${two(day)}.${two(month + 1)}.2026`,
    lines,
    net,
    vat,
    total,
    printedTotal: seed.issue === 'total_mismatch' ? Math.round((total - 36) * 100) / 100 : total,
    printedVat: seed.issue === 'vat_missing' ? null : seed.issue === 'vat_format' ? seed.supplier.vat.replace(/\./g, '').replace('CHE-', 'CHE ') : seed.supplier.vat,
  }
}

const LOREM = [
  'Payment is due within 30 days of the invoice date without deduction. After the due date, default interest of 5% per year applies without further notice.',
  'Goods remain the property of the supplier until payment has been received in full. Complaints must be raised in writing within 8 days of receipt.',
  'Either party may terminate this agreement with a notice period of 20 days to the end of a calendar month. Notice must be given in writing.',
  'The place of performance and exclusive place of jurisdiction is the registered office of the supplier. Swiss law applies, excluding the UN Convention on Contracts for the International Sale of Goods.',
  'Prices are in Swiss francs and exclude value added tax unless stated otherwise. Transport and packaging are charged at cost.',
]

function drawInvoice(builder: PageBuilder, seed: DocSeed): void {
  const facts = invoiceFacts(seed)
  const { supplier } = seed
  builder.figure('logo', 110, 108, 72, 72, 'Company logo: a white triangle on a dark blue square.')
  builder.text('title', 204, 112, supplier.name, { size: 27, bold: true, width: 520 })
  builder.text('paragraph', 204, 152, `${supplier.street} · ${supplier.city}`, { size: 14, colour: '#555', width: 520 })
  builder.text('heading', 884, 112, 'INVOICE', { size: 31, bold: true, level: 1, width: 246, align: 'right' })
  builder.rule(110, 222, 1020)

  builder.text('heading', 110, 262, 'Bill to', { size: 14, bold: true, level: 2, colour: '#555' })
  builder.text('paragraph', 110, 288, 'Helvetia Treuhand & Partner AG Accounts payable Bahnhofstrasse 42 8001 Zürich', { size: 17, width: 300, lineHeight: 26 })

  let y = 262
  const kv = (key: string, value: string) => {
    y = builder.keyValue(700, y, key, value, { size: 17, gap: 170 }) + 6
  }
  kv('Invoice no.', facts.number)
  kv('Invoice date', facts.date)
  kv('Due date', facts.due)
  if (facts.printedVat) kv('VAT no.', facts.printedVat)
  kv('Customer no.', `K-${10000 + seed.index * 13}`)

  const rows = [
    ['Pos', 'Description', 'Qty', 'Unit price', 'Amount'],
    ...facts.lines.map((line, index) => [String(index + 1), line.description, String(line.quantity), money(line.unit), money(line.amount)]),
  ]
  let bottom = builder.table(110, 500, [70, 520, 100, 160, 170], rows, { rowHeight: 44, align: ['left', 'left', 'right', 'right', 'right'] })

  bottom += 28
  bottom = builder.keyValue(760, bottom, 'Net', `CHF ${money(facts.net)}`, { size: 17, gap: 200 }) + 6
  bottom = builder.keyValue(760, bottom, 'VAT 8.1%', `CHF ${money(facts.vat)}`, { size: 17, gap: 200 }) + 6
  builder.rule(760, bottom + 2, 370)
  bottom = builder.keyValue(760, bottom + 12, 'Total', `CHF ${money(facts.printedTotal)}`, { size: 21, bold: true, gap: 200 }) + 6

  if (seed.source === 'scan') {
    builder.text('other', 150, bottom - 70, 'paid 14.4. MK', { size: 26, handwritten: true, width: 320 })
    builder.figure('stamp', 470, bottom - 120, 150, 150, 'Round red stamp reading PAID.')
  }

  builder.text('paragraph', 110, bottom + 60, `Please pay within 30 days to IBAN CH93 0076 2011 6238 5295 7, quoting ${facts.number}. Thank you for your order.`, { size: 16, width: 760 })
  builder.rule(110, 1622, 1020)
  builder.text('footer', 110, 1636, `${supplier.name} · ${supplier.street} · ${supplier.city} · ${supplier.vat}`, { size: 13, colour: '#666', width: 820 })
  builder.text('page_number', 980, 1636, `Page 1 of ${seed.pageCount}`, { size: 13, colour: '#666', width: 150, align: 'right' })
}

function drawTerms(builder: PageBuilder, seed: DocSeed, page: number): void {
  const title = seed.kind === 'contract' ? (page === 1 ? 'Framework service agreement' : 'Framework service agreement, continued') : 'General terms and conditions'
  builder.text(page === 1 ? 'title' : 'header', 110, 112, title, { size: page === 1 ? 30 : 14, bold: page === 1, colour: page === 1 ? '#1c1c1c' : '#666', width: 900 })
  let y = page === 1 ? 190 : 160
  const sections = ['Scope', 'Prices and payment', 'Term and termination', 'Liability', 'Final provisions']
  sections.slice(0, page === seed.pageCount ? 3 : 5).forEach((heading, index) => {
    y = builder.text('heading', 110, y, `${(page - 1) * 5 + index + 1}. ${heading}`, { size: 20, bold: true, level: 2, width: 900 }) + 10
    y = builder.text('paragraph', 110, y, `${LOREM[(index + page) % LOREM.length]!} ${LOREM[(index + page + 2) % LOREM.length]!}`, { size: 16, width: 1020, lineHeight: 25 }) + 14
    if (index === 1) {
      for (const item of ['Invoices are issued monthly in arrears.', 'Travel time is charged at half the hourly rate.', 'Expenses are passed on at cost, with receipts.']) {
        y = builder.text('list_item', 150, y, `• ${item}`, { size: 16, width: 960, lineHeight: 25 }) + 4
      }
      y += 12
    }
  })
  if (page === seed.pageCount) {
    builder.figure('signature', 130, y + 60, 300, 90, 'A handwritten signature in blue ink.')
    builder.rule(110, y + 160, 360)
    builder.text('caption', 110, y + 170, `For ${seed.supplier.name}, Zürich, 12 March 2026`, { size: 14, colour: '#555', width: 500 })
  }
  builder.rule(110, 1622, 1020)
  builder.text('page_number', 980, 1636, `Page ${page} of ${seed.pageCount}`, { size: 13, colour: '#666', width: 150, align: 'right' })
}

function drawStatement(builder: PageBuilder, seed: DocSeed, page: number): void {
  const random = prng(seed.index * 977 + page)
  builder.text('title', 110, 112, 'Account statement', { size: 30, bold: true, width: 700 })
  builder.text('paragraph', 110, 158, 'Kantonalbank Limmat · Paradeplatz 8 · 8001 Zürich', { size: 14, colour: '#555', width: 700 })
  let y = 220
  for (const [key, value] of [
    ['Account holder', 'Helvetia Treuhand & Partner AG'],
    ['IBAN', 'CH93 0076 2011 6238 5295 7'],
    ['Period', `01.${String((seed.index % 12) + 1).padStart(2, '0')}.2026 to 28.${String((seed.index % 12) + 1).padStart(2, '0')}.2026`],
  ] as const) {
    y = builder.keyValue(110, y, key, value, { size: 17, gap: 190 }) + 6
  }
  let balance = 48_250.4 + seed.index * 311
  y = builder.keyValue(110, y, page === 1 ? 'Opening balance' : 'Balance carried forward', `CHF ${money(balance)}`, { size: 17, gap: 250 }) + 26
  const rows = [['Date', 'Description', 'Debit', 'Credit', 'Balance']]
  for (let row = 0; row < 14; row += 1) {
    const credit = random() > 0.62
    const amount = Math.round((40 + random() * 4200) * 100) / 100
    balance = Math.round((balance + (credit ? amount : -amount)) * 100) / 100
    const supplier = SUPPLIERS[Math.floor(random() * SUPPLIERS.length)]!
    rows.push([`${String(2 + row * 2).padStart(2, '0')}.${String((seed.index % 12) + 1).padStart(2, '0')}.`, credit ? `Incoming payment ${supplier.name}` : `Payment order ${supplier.name}`, credit ? '' : money(amount), credit ? money(amount) : '', money(balance)])
  }
  y = builder.table(110, y, [100, 470, 140, 140, 170], rows, { rowHeight: 40, size: 15, align: ['left', 'left', 'right', 'right', 'right'] })
  builder.keyValue(700, y + 28, page === seed.pageCount ? 'Closing balance' : 'Balance to carry forward', `CHF ${money(balance)}`, { size: 18, bold: true, gap: 250 })
  builder.rule(110, 1622, 1020)
  builder.text('page_number', 980, 1636, `Page ${page} of ${seed.pageCount}`, { size: 13, colour: '#666', width: 150, align: 'right' })
}

const pageCache = new Map<string, BuiltPage>()

export function buildPage(seed: DocSeed, page: number, draw: boolean): BuiltPage {
  const key = `${seed.docId}:${page}:${draw}`
  const cached = pageCache.get(key)
  if (cached) return cached
  const builder = new PageBuilder({ docId: seed.docId, page, kind: seed.source, seed: seed.index + 1 }, draw)
  if (seed.kind === 'statement') drawStatement(builder, seed, page)
  else if (seed.kind === 'contract' || page > 1) drawTerms(builder, seed, page)
  else drawInvoice(builder, seed)
  const built = builder.finish()
  if (seed.source === 'scan') addAlternatives(built.elements)
  if (draw && pageCache.size > 24) pageCache.clear()
  if (draw) pageCache.set(key, built)
  return built
}

/** On scans, a second engine read some regions differently. Kept, never discarded (invariant 6). */
function addAlternatives(elements: Element[]): void {
  for (const element of elements) {
    if (element.kind === 'key_value' && element.key === 'Invoice date') {
      element.confidence = 0.62
      element.alternatives.push({
        text: element.text.replace(/(\d)\.(\d\d)\.2026/, '$1.08.2026'),
        confidence: 0.58,
        provenance: { engine: 'read.tesseract', engine_version: '5.5.1', level: 1, stage_run_id: 'sr_alt_tesseract', model: null },
      })
      element.alternatives.push({
        text: element.text,
        confidence: 0.93,
        provenance: { engine: 'parse.openai_compatible', engine_version: '0.1.0', level: 3, stage_run_id: 'sr_alt_vlm', model: 'granite-docling-258m' },
      })
    }
    if (element.kind === 'table') {
      element.alternatives.push({
        text: element.text.replace('Qty', 'Oty').replace(/1\b/, 'l'),
        confidence: 0.71,
        provenance: { engine: 'read.tesseract', engine_version: '5.5.1', level: 1, stage_run_id: 'sr_alt_tesseract', model: null },
      })
    }
  }
}

function pageStatus(seed: DocSeed, page: number): RollupStatus {
  if (seed.kind !== 'invoice') return 'ok'
  const flaggedPage = seed.index === 0 ? 3 : 1
  if (page !== flaggedPage) return 'ok'
  if (seed.issue === 'total_mismatch') return seed.index === 0 ? 'flagged' : 'rejected'
  return seed.issue === 'none' || seed.issue === 'number_corrected' ? 'ok' : 'flagged'
}

export function summaryOf(seed: DocSeed): DocumentSummary {
  const pages = Array.from({ length: seed.pageCount }, (_, index) => ({ index: index + 1, status: pageStatus(seed, index + 1), kind: seed.source }))
  const worst: RollupStatus = pages.some((page) => page.status === 'rejected') ? 'rejected' : pages.some((page) => page.status === 'flagged') ? 'flagged' : 'ok'
  return {
    doc_id: seed.docId,
    path: seed.path,
    media_type: seed.mediaType,
    doc_type: seed.kind === 'invoice' ? 'finance.invoice' : seed.kind === 'statement' ? 'finance.bank_statement' : 'legal.contract',
    page_count: seed.pageCount,
    status: worst,
    pages,
    state: 'ok',
    error: null,
    message: '',
  }
}

export function documentOf(seed: DocSeed, page: number | null): Document {
  const summary = summaryOf(seed)
  const pages = Array.from({ length: seed.pageCount }, (_, index) => index + 1)
  const wanted = page === null ? pages : pages.filter((index) => index === page)
  const sha = (seed.docId + seed.docId + seed.docId + seed.docId).slice(0, 64)
  return {
    schema_version: 1,
    doc_id: seed.docId,
    source: { sha256: sha, path: seed.path, media_type: seed.mediaType, size: 84_000 + seed.index * 731, parent_sha256: null, duplicate_of: null, claimed_media_type: null },
    doc_type: summary.doc_type,
    languages: ['en'],
    pages: pages.map((index) => ({
      index,
      width_pt: 595.28,
      height_pt: 841.89,
      image: { sha256: sha, media_type: 'image/png', size: 412_000, name: `page-${index}.png` },
      working_image: seed.source === 'scan' ? { sha256: sha, media_type: 'image/png', size: 388_000, name: `page-${index}-working.png` } : null,
      quality:
        seed.source === 'scan'
          ? { kind: 'scan', dpi: 200, blur: 0.21, skew_deg: 1.4, rotation: 0, contrast: 0.58, has_text_layer: false, text_layer_trusted: false, handwriting_ratio: 0.04, languages: ['en', 'de'] }
          : { kind: 'digital', dpi: null, blur: 0, skew_deg: 0, rotation: 0, contrast: 1, has_text_layer: true, text_layer_trusted: true, handwriting_ratio: 0, languages: ['en'] },
      virtual: false,
    })),
    elements: wanted.flatMap((index) => buildPage(seed, index, true).elements),
    relations: [],
  }
}


